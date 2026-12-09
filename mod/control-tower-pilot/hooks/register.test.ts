import { expect, mock, test, type Engine } from 'claude-code/testing';
import type { On, TurnStepInput } from 'claude-code';

/**
 * The pilot, run against the engine's own test kit: a quota reading goes in
 * beneath it, a model request goes through it, and the test reads which model
 * and effort reached the bottom.
 */

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-09T12:00:00Z');

interface Sent {
  model: string;
  effort?: unknown;
}

function world(
  on: On,
  rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[],
  store: Record<string, unknown> = {},
): Sent[] {
  mock.clock(on, { now: NOW });
  mock.store(on, store);
  on('session.usage', () => ({
    value: { startedAt: NOW - HOUR, context: { window: 200_000 }, rateLimits },
  }));
  const sent: Sent[] = [];
  // Nothing sits beneath the plugins in a test, so a prompt needs a bottom to land on.
  on('prompt.submit', (_, e) => ({ text: e.text }) as never);
  on('turn.step', async function* (_, e) {
    sent.push({ model: e.model, effort: e.effort });
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: null,
    };
  });
  return sent;
}

async function step(
  $: Engine,
  turnId: string,
  model = 'claude-opus-5-5',
  extra: Partial<TurnStepInput> = {},
): Promise<void> {
  const stream = $.turn.step({
    turnId,
    index: 0,
    model,
    effort: 'high',
    messageCount: 3,
    ...extra,
  });
  for await (const _ of stream) void _;
}

const resetIn = (ms: number) => new Date(NOW + ms).toISOString();

test('on pace, the chosen model goes through untouched', async ($, on) => {
  const sent = world(on, [
    { kind: 'five_hour', percentUsed: 20, resetsAt: resetIn(2.5 * HOUR) },
    { kind: 'seven_day', percentUsed: 30, resetsAt: resetIn(4 * 24 * HOUR) },
  ]);
  await step($, 't1');
  expect(sent).toEqual([{ model: 'claude-opus-5-5', effort: 'high' }]);
});

test('a filling window steps opus down to sonnet, effort kept', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 84, resetsAt: resetIn(1 * HOUR) }]);
  await step($, 't1');
  expect(sent).toEqual([{ model: 'sonnet', effort: 'high' }]);
});

test('a pace that runs dry before the reset steps down early', async ($, on) => {
  // 50% used one hour into a five-hour window: dry in one more hour, reset in four.
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 50, resetsAt: resetIn(4 * HOUR) }]);
  await step($, 't1');
  expect(sent[0]?.model).toBe('sonnet');
});

test('a nearly spent window also lowers the effort', async ($, on) => {
  const sent = world(on, [{ kind: 'seven_day', percentUsed: 96, resetsAt: resetIn(24 * HOUR) }]);
  await step($, 't1');
  expect(sent).toEqual([{ model: 'sonnet', effort: 'low' }]);
});

test('a 1M context window is kept when stepping down', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 90, resetsAt: resetIn(HOUR) }]);
  await step($, 't1', 'claude-opus-5-5[1m]');
  expect(sent[0]?.model).toBe('sonnet[1m]');
});

test('sonnet and haiku are never touched', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 99, resetsAt: resetIn(HOUR) }]);
  await step($, 't1', 'claude-haiku-5-5');
  expect(sent[0]?.model).toBe('claude-haiku-5-5');
});

test('turned off, it changes nothing', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 99, resetsAt: resetIn(HOUR) }], {
    enabled: false,
  });
  await step($, 't1');
  expect(sent[0]?.model).toBe('claude-opus-5-5');
});

test('no quota reading (an API key session) changes nothing', async ($, on) => {
  const sent = world(on, []);
  await step($, 't1');
  expect(sent[0]?.model).toBe('claude-opus-5-5');
});

test('once engaged, it holds until the window is clearly back under the line', async ($, on) => {
  const limits = [{ kind: 'five_hour', percentUsed: 82, resetsAt: resetIn(0.5 * HOUR) }];
  const sent = world(on, limits);
  await step($, 't1');
  limits[0] = { ...limits[0]!, percentUsed: 78 };
  await step($, 't2');
  limits[0] = { ...limits[0]!, percentUsed: 70 };
  await step($, 't3');
  expect(sent.map((s) => s.model)).toEqual(['sonnet', 'sonnet', 'claude-opus-5-5']);
});

test('a turn keeps the model decided at its first step', async ($, on) => {
  const limits = [{ kind: 'five_hour', percentUsed: 20, resetsAt: resetIn(3 * HOUR) }];
  const sent = world(on, limits);
  await step($, 't1');
  limits[0] = { ...limits[0]!, percentUsed: 90 };
  await step($, 't1', 'claude-opus-5-5', { index: 1 });
  expect(sent.map((s) => s.model)).toEqual(['claude-opus-5-5', 'claude-opus-5-5']);
});

test('/tower-pilot off and on are remembered', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 90, resetsAt: resetIn(HOUR) }]);
  const presentation = { layout: 'main', columns: 80 };
  const origin = { kind: 'composer' };
  await $.command.run({ command: 'tower-pilot', args: 'off', origin, presentation } as never);
  await step($, 't1');
  await $.command.run({ command: 'tower-pilot', args: 'on', origin, presentation } as never);
  await step($, 't2');
  expect(sent.map((s) => s.model)).toEqual(['claude-opus-5-5', 'sonnet']);
});

// ---- the task reading -------------------------------------------------------

async function prompt($: Engine, text: string): Promise<void> {
  await $.prompt.submit({ text } as never);
}

test('plain text work goes to sonnet at low effort, quota or not', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, 'Reformule ce paragraphe pour qu il soit plus court');
  await step($, 't1');
  expect(sent).toEqual([{ model: 'sonnet', effort: 'low' }]);
});

test('ordinary work goes to sonnet with the effort kept', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, 'Ajoute un bouton Exporter sur la page des factures');
  await step($, 't1');
  expect(sent).toEqual([{ model: 'sonnet', effort: 'high' }]);
});

test('careful work keeps the model chosen', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, 'Débogue pourquoi le paiement échoue une fois sur dix');
  await step($, 't1');
  expect(sent).toEqual([{ model: 'claude-opus-5-5', effort: 'high' }]);
});

test('careful work still steps down when the quota is nearly spent', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 97, resetsAt: resetIn(HOUR) }]);
  await prompt($, 'Débogue pourquoi le paiement échoue une fois sur dix');
  await step($, 't1');
  expect(sent).toEqual([{ model: 'sonnet', effort: 'low' }]);
});

test('a hard prompt brings the big model back at once, an easy one takes two', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, 'Reformule ce paragraphe');
  await step($, 't1'); // simple: down
  await prompt($, 'Il y a une race condition dans la file des jobs');
  await step($, 't2'); // hard: straight back up
  await prompt($, 'Reformule ce titre');
  await step($, 't3'); // first easy prompt after hard: stays
  await prompt($, 'Reformule cette phrase');
  await step($, 't4'); // second in a row: down
  expect(sent.map((s) => s.model)).toEqual([
    'sonnet',
    'claude-opus-5-5',
    'claude-opus-5-5',
    'sonnet',
  ]);
});

test('"ok" carries on the work it answers', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, 'Fais un audit de sécurité de cette API');
  await step($, 't1');
  await prompt($, 'ok');
  await step($, 't2');
  expect(sent.map((s) => s.model)).toEqual(['claude-opus-5-5', 'claude-opus-5-5']);
});

test('a relauncher command is open-ended work and keeps its model', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, '/autonomous-mode');
  await step($, 't1');
  expect(sent[0]?.model).toBe('claude-opus-5-5');
});

test('a subagent is not judged by the prompt, only by the quota', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, 'Reformule ce paragraphe');
  await step($, 't1', 'claude-opus-5-5', { agentId: 'sub1' });
  expect(sent[0]?.model).toBe('claude-opus-5-5');
});

test('/tower-pilot routing off leaves only the quota in charge', async ($, on) => {
  const sent = world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  const presentation = { layout: 'main', columns: 80 };
  const origin = { kind: 'composer' };
  await $.command.run({
    command: 'tower-pilot',
    args: 'routing off',
    origin,
    presentation,
  } as never);
  await prompt($, 'Reformule ce paragraphe');
  await step($, 't1');
  expect(sent[0]?.model).toBe('claude-opus-5-5');
});

test('/tower-pilot says what it read and what it will do', async ($, on) => {
  world(on, [{ kind: 'five_hour', percentUsed: 5, resetsAt: resetIn(4 * HOUR) }]);
  await prompt($, 'Reformule ce paragraphe');
  const presentation = { layout: 'main', columns: 80 };
  const origin = { kind: 'composer' };
  const said = await $.command.run({
    command: 'tower-pilot',
    args: '',
    origin,
    presentation,
  } as never);
  expect(said.text).toContain('Last prompt: simple');
  expect(said.text).toContain('Next request: sonnet, low effort (plain text work)');
});
