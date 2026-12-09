import type { Register } from 'claude-code';

/**
 * Control Tower pilot.
 *
 * The status line can only advise: Claude Code draws what it prints and offers it
 * no way to act. This mod is the half that acts. Before each model request it
 * reads the subscription's rate-limit windows, the same figures the status line
 * shows, and when one is about to run out it sends the request to Sonnet instead
 * of Opus, at low effort when the window is nearly spent. When the window has
 * room again, requests go back to the model the person chose.
 *
 * Three rules keep it from costing more than it saves:
 *
 *  - It only ever steps down, never up, and never touches Sonnet or Haiku. It
 *    cannot know what the work needs, only what the quota can bear.
 *  - It decides once per turn, at the turn's first request, and holds that choice
 *    for every step of the turn. The prompt cache is kept per model, so a switch
 *    re-reads the conversation once; switching back and forth inside a turn would
 *    pay that again and again.
 *  - Once engaged it stays engaged until the window is clearly back on pace
 *    (hysteresis), for the same reason.
 *
 * `/tower-pilot off` turns it off, `/tower-pilot on` back on, `/tower-pilot` shows
 * what it would do now and why.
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
  readonly easeAt: number;
  readonly conserveAt: number;
}

interface Decision {
  readonly level: Level;
  readonly reason: string;
}

const DEFAULTS: Settings = { enabled: true, easeAt: 80, conserveAt: 95 };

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
  const [enabled, easeAt, conserveAt] = await Promise.all([
    get('enabled'),
    get('easeAt'),
    get('conserveAt'),
  ]);
  return {
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULTS.enabled,
    easeAt: typeof easeAt === 'number' ? easeAt : DEFAULTS.easeAt,
    conserveAt: typeof conserveAt === 'number' ? conserveAt : DEFAULTS.conserveAt,
  };
}

export const register: Register = (on) => {
  /** The level in force, kept across turns for hysteresis. Starts over on reload. */
  let engaged: Level = 'none';
  /** The decision taken at each turn's first step, held for the rest of the turn. */
  const byTurn = new Map<string, Level>();

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tower-pilot',
      description: 'Control Tower pilot: show what it does now, or turn it on or off',
    });
    return next(e);
  });

  on('command.run', { command: 'tower-pilot' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase();
    if (arg === 'off' || arg === 'on') {
      await $.store.set('enabled', arg === 'on');
      if (arg === 'off') engaged = 'none';
      return {
        text:
          arg === 'on'
            ? 'Control Tower pilot is on: it steps down to Sonnet when a quota runs short.'
            : 'Control Tower pilot is off: every request uses the model you chose.',
      };
    }
    const settings = await loadSettings((key) => $.store.get(key));
    const { rateLimits } = await $.session.usage();
    const decision = decide(readWindows(rateLimits), await $.clock.now(), settings, engaged);
    const figures = rateLimits.map((r) => `${r.kind} ${r.percentUsed}%`).join(', ');
    return {
      text: [
        `Control Tower pilot is ${settings.enabled ? 'on' : 'off'} (steps down at ${settings.easeAt}%, low effort at ${settings.conserveAt}%).`,
        `Now: ${decision.level} - ${decision.reason}.`,
        figures === '' ? 'No quota reading yet.' : `Quota: ${figures}.`,
        'Use /tower-pilot off or /tower-pilot on.',
      ].join('\n'),
    };
  });

  on('turn.step', async function* ($, e, next) {
    let level = byTurn.get(e.turnId);

    if (level === undefined) {
      const settings = await loadSettings((key) => $.store.get(key));
      const { rateLimits } = await $.session.usage();
      const decision = decide(readWindows(rateLimits), await $.clock.now(), settings, engaged);
      level = decision.level;
      byTurn.set(e.turnId, level);
      if (byTurn.size > 200) byTurn.delete(byTurn.keys().next().value as string);

      // Only the main loop moves the hysteresis and speaks: a subagent follows it.
      if (e.agentId === undefined && level !== engaged) {
        engaged = level;
        $.ui.toast(
          level === 'none'
            ? `Control Tower: back to your model (${decision.reason})`
            : `Control Tower: ${decision.reason}`,
        );
        $.ui.status(level === 'none' ? undefined : `pilot: ${level}`);
      }
    }

    if (level === 'none' || !HEAVY.test(e.model)) return yield* next(e);

    const lowerEffort = level === 'conserve' && typeof e.effort === 'string' && e.effort !== 'low';

    return yield* next({
      ...e,
      model: steppedDown(e.model),
      ...(lowerEffort ? { effort: 'low' as const } : {}),
    });
  });
};
