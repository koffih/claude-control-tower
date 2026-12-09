import type { Register } from 'claude-code';
import { classifyTask, type TaskLevel } from './classify.js';

/**
 * Control Tower pilot.
 *
 * The status line can only advise: Claude Code draws what it prints and offers it
 * no way to act. This mod is the half that acts. Before each model request it
 * chooses the model for the work in front of it, from two independent signals:
 *
 *  1. **The task** (the main signal). Each prompt is read locally for what kind of
 *     work it asks for (see `classify.ts`). Plain text work goes to Sonnet at low
 *     effort, ordinary coding to Sonnet, and anything that needs careful
 *     reasoning (debugging, architecture, security, maths, migrations) keeps the
 *     model the person chose.
 *  2. **The quota** (a safety net). When a rate-limit window is about to run out,
 *     the request goes to Sonnet whatever the task, at low effort when the window
 *     is nearly spent, so a limit does not stop the work.
 *
 * Either signal can step a request down; neither can step it up, and Sonnet and
 * Haiku are never touched. Rules that keep it from costing more than it saves:
 *
 *  - It decides once per turn, at the turn's first request, and holds that choice
 *    for every step of the turn. The prompt cache is kept per model, so a switch
 *    re-reads the conversation once; flipping inside a turn would pay it again.
 *  - A hard prompt brings the big model back at once (quality first), but it takes
 *    two easy prompts in a row to step down from it, so one quick question in the
 *    middle of a hard session does not make the model flip twice.
 *  - A bare "ok" or "continue" carries on the level of the work it answers.
 *  - A quota that has triggered the pilot is released only once clearly back on
 *    pace (hysteresis).
 *
 * Limits worth knowing: the pilot reads the prompt text, so a long autonomous
 * session started by one command (a relauncher's `/autonomous-mode`) is judged as
 * hard and keeps its model, only the quota can step it down. And it never sees
 * what the model is about to do, only what it was asked.
 *
 * `/tower-pilot` shows what it would do now and why; `off`/`on` stop and start
 * it; `routing off`/`routing on` switches the task reading alone.
 */

const FIVE_HOUR_MS = 5 * 3_600_000;
const SEVEN_DAY_MS = 7 * 24 * 3_600_000;

type Level = 'none' | 'ease' | 'conserve';

interface Window {
  readonly label: '5h' | '7d';
  readonly used: number;
  readonly resetsAt: number | null;
  readonly lengthMs: number;
}

interface Settings {
  readonly enabled: boolean;
  /** Whether prompts are read for the kind of work they ask for. */
  readonly routing: boolean;
  readonly easeAt: number;
  readonly conserveAt: number;
}

interface Decision {
  readonly level: Level;
  readonly reason: string;
}

const DEFAULTS: Settings = { enabled: true, routing: true, easeAt: 80, conserveAt: 95 };

/** Points a window must fall back below a threshold before the pilot lets go. */
const RELEASE_MARGIN = 5;

/** Models worth stepping down from. Sonnet and Haiku are left alone. */
const HEAVY = /opus|fable/i;

function readWindows(
  rateLimits: readonly { kind: string; percentUsed: number; resetsAt?: string }[],
): Window[] {
  const windows: Window[] = [];
  for (const limit of rateLimits) {
    const label = limit.kind === 'five_hour' ? '5h' : limit.kind === 'seven_day' ? '7d' : null;
    if (label === null) continue;
    const parsed = limit.resetsAt === undefined ? Number.NaN : Date.parse(limit.resetsAt);
    windows.push({
      label,
      used: limit.percentUsed,
      resetsAt: Number.isNaN(parsed) ? null : parsed,
      lengthMs: label === '5h' ? FIVE_HOUR_MS : SEVEN_DAY_MS,
    });
  }
  return windows;
}

/**
 * True when the window runs out before it resets at the average rate so far.
 *
 * Silent in the first tenth of a window, where one large request extrapolates to
 * a fantasy. `slack` stretches the time left, so that letting go needs a clearly
 * healthier pace than engaging did.
 */
function exhaustsBeforeReset(window: Window, now: number, slack = 1): boolean {
  if (window.resetsAt === null || window.used <= 0) return false;
  const msToReset = window.resetsAt - now;
  if (msToReset <= 0 || msToReset > window.lengthMs) return false;
  const elapsedMs = window.lengthMs - msToReset;
  if (elapsedMs < window.lengthMs * 0.1) return false;
  if (window.used >= 100) return true;
  const msToExhaustion = ((100 - window.used) / window.used) * elapsedMs;
  return msToExhaustion * slack < msToReset;
}

export function decide(
  windows: readonly Window[],
  now: number,
  settings: Settings,
  engaged: Level,
): Decision {
  if (!settings.enabled) return { level: 'none', reason: 'pilot is off' };
  if (windows.length === 0) return { level: 'none', reason: 'no quota reading yet' };

  // While engaged, every threshold sits a little lower, so a window hovering at
  // the line does not flip the model on every turn.
  const hold = engaged === 'none' ? 0 : RELEASE_MARGIN;
  const conserveAt = settings.conserveAt - (engaged === 'conserve' ? hold : 0);
  const easeAt = settings.easeAt - hold;

  for (const w of windows) {
    if (w.used >= conserveAt) {
      return {
        level: 'conserve',
        reason: `${w.label} limit at ${Math.round(w.used)}% - sonnet at low effort until it resets`,
      };
    }
  }
  for (const w of windows) {
    if (w.used >= easeAt) {
      return {
        level: 'ease',
        reason: `${w.label} limit at ${Math.round(w.used)}% - sonnet until it resets`,
      };
    }
    if (exhaustsBeforeReset(w, now, engaged === 'none' ? 1 : 0.8)) {
      return {
        level: 'ease',
        reason: `${w.label} quota would run out before it resets at this pace - sonnet for now`,
      };
    }
  }
  return { level: 'none', reason: 'quota on pace - your own model' };
}

/** The model to send instead, keeping a 1M context window where one was asked for. */
export function steppedDown(model: string): string {
  return /\[1m\]/i.test(model) ? 'sonnet[1m]' : 'sonnet';
}

async function loadSettings(get: (key: string) => Promise<unknown>): Promise<Settings> {
  const [enabled, routing, easeAt, conserveAt] = await Promise.all([
    get('enabled'),
    get('routing'),
    get('easeAt'),
    get('conserveAt'),
  ]);
  return {
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULTS.enabled,
    routing: typeof routing === 'boolean' ? routing : DEFAULTS.routing,
    easeAt: typeof easeAt === 'number' ? easeAt : DEFAULTS.easeAt,
    conserveAt: typeof conserveAt === 'number' ? conserveAt : DEFAULTS.conserveAt,
  };
}

/** Easy prompts in a row needed before leaving a hard session's model. */
export const EASY_STREAK_TO_STEP_DOWN = 2;

/**
 * The level to apply after a new prompt, given the one in force.
 *
 * Up is immediate, down is earned: `hard` always wins at once; an easier prompt
 * only takes effect after `EASY_STREAK_TO_STEP_DOWN` in a row, unless nothing
 * hard is in force (the start of a session, or already stepped down).
 */
export function nextApplied(
  applied: TaskLevel | null,
  streak: number,
  reading: TaskLevel,
): { applied: TaskLevel; streak: number } {
  if (reading === 'hard') return { applied: 'hard', streak: 0 };
  const easy = streak + 1;
  if (applied === 'hard' && easy < EASY_STREAK_TO_STEP_DOWN)
    return { applied: 'hard', streak: easy };
  return { applied: reading, streak: easy };
}

/** What to send for a request: step down, and whether to lower the effort too. */
export function planFor(
  quota: Level,
  task: TaskLevel | null,
  routing: boolean,
): { down: boolean; low: boolean; reason: string } {
  const byTask = routing && task !== null && task !== 'hard';
  const down = quota !== 'none' || byTask;
  const low = quota === 'conserve' || (routing && task === 'simple');
  const reason =
    quota !== 'none' && byTask
      ? 'quota and task both say a smaller model'
      : quota !== 'none'
        ? 'quota is running short'
        : byTask
          ? task === 'simple'
            ? 'plain text work'
            : 'ordinary work'
          : 'careful work';
  return { down, low, reason };
}

export const register: Register = (on) => {
  /** The quota level in force, kept across turns for hysteresis. Starts over on reload. */
  let quota: Level = 'none';
  /** The task level applied to the main loop, and the easy prompts in a row so far. */
  let applied: TaskLevel | null = null;
  let streak = 0;
  /** The last reading, for `/tower-pilot` and for "ok"/"continue" to inherit. */
  let lastReading: { level: TaskLevel; why: string } | null = null;
  /** What the status line last showed, so a toast only speaks when it changes. */
  let shown = 'hard';
  /** The plan taken at each turn's first step, held for the rest of the turn. */
  const byTurn = new Map<string, { down: boolean; low: boolean }>();

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tower-pilot',
      description:
        'Control Tower pilot: show what it does now, or turn it or its task reading on or off',
    });
    return next(e);
  });

  on('command.run', { command: 'tower-pilot' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase().replace(/\s+/g, ' ');
    if (arg === 'off' || arg === 'on') {
      await $.store.set('enabled', arg === 'on');
      if (arg === 'off') quota = 'none';
      return {
        text:
          arg === 'on'
            ? 'Control Tower pilot is on: it picks the model for the work, and steps down when a quota runs short.'
            : 'Control Tower pilot is off: every request uses the model you chose.',
      };
    }
    if (arg === 'routing off' || arg === 'routing on') {
      await $.store.set('routing', arg === 'routing on');
      return {
        text:
          arg === 'routing on'
            ? 'Task reading is on: simple work goes to a smaller model.'
            : 'Task reading is off: only the quota can step the model down.',
      };
    }
    const settings = await loadSettings((key) => $.store.get(key));
    const { rateLimits } = await $.session.usage();
    const decision = decide(readWindows(rateLimits), await $.clock.now(), settings, quota);
    const plan = planFor(decision.level, applied, settings.routing);
    const figures = rateLimits.map((r) => `${r.kind} ${r.percentUsed}%`).join(', ');
    return {
      text: [
        `Control Tower pilot is ${settings.enabled ? 'on' : 'off'}; task reading is ${settings.routing ? 'on' : 'off'}.`,
        lastReading === null
          ? 'No prompt read yet.'
          : `Last prompt: ${lastReading.level} (${lastReading.why}); applied: ${applied ?? 'none'}.`,
        `Quota: ${figures === '' ? 'no reading yet' : figures} - ${decision.reason}.`,
        `Next request: ${plan.down ? `sonnet${plan.low ? ', low effort' : ''}` : 'your model'} (${plan.reason}).`,
        'Use /tower-pilot off|on, or /tower-pilot routing off|on.',
      ].join('\n'),
    };
  });

  // The task reading: one look at each prompt the person (or a relauncher) sends.
  // Nothing here changes the prompt, it only notes what kind of work it asks for.
  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta === true) return next(e);

    const settings = await loadSettings((key) => $.store.get(key));
    if (!settings.enabled || !settings.routing) return next(e);

    const reading =
      e.command !== undefined
        ? { level: 'hard' as const, why: 'a command that starts open-ended work' }
        : classifyTask(e.text, lastReading?.level ?? null);

    lastReading = reading;
    ({ applied, streak } = nextApplied(applied, streak, reading.level));
    return next(e);
  });

  on('turn.step', async function* ($, e, next) {
    let plan = byTurn.get(e.turnId);

    if (plan === undefined) {
      const settings = await loadSettings((key) => $.store.get(key));
      const { rateLimits } = await $.session.usage();
      const decision = decide(readWindows(rateLimits), await $.clock.now(), settings, quota);
      const isMain = e.agentId === undefined;

      // A subagent has its own job, which the prompt did not describe: for it only
      // the quota counts. The main loop also reads the task.
      const taskLevel = isMain && settings.enabled ? applied : null;
      const made = settings.enabled
        ? planFor(decision.level, taskLevel, settings.routing)
        : { down: false, low: false, reason: 'pilot is off' };
      plan = { down: made.down, low: made.low };
      byTurn.set(e.turnId, plan);
      if (byTurn.size > 200) byTurn.delete(byTurn.keys().next().value as string);

      if (isMain) {
        quota = decision.level;
        const label = !made.down ? 'hard' : made.low ? 'low' : 'down';
        if (label !== shown) {
          shown = label;
          $.ui.toast(
            made.down
              ? `Control Tower: ${made.reason} - sonnet${made.low ? ', low effort' : ''}`
              : `Control Tower: ${made.reason} - back to your model`,
          );
          $.ui.status(made.down ? `pilot: ${made.low ? 'sonnet low' : 'sonnet'}` : undefined);
        }
      }
    }

    if (!plan.down || !HEAVY.test(e.model)) return yield* next(e);

    const lowerEffort = plan.low && typeof e.effort === 'string' && e.effort !== 'low';

    return yield* next({
      ...e,
      model: steppedDown(e.model),
      ...(lowerEffort ? { effort: 'low' as const } : {}),
    });
  });
};
