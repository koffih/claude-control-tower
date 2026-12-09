import { describe, expect, it } from 'vitest';
import { FIVE_HOUR_WINDOW_MS, SEVEN_DAY_WINDOW_MS, windowPace } from '../../model/quota.js';
import { FIXTURE_NOW, makeSnapshot } from '../../testing/fixtures.js';
import { DEFAULT_THRESHOLDS } from '../thresholds.js';
import { costVelocityRule } from './cost-rules.js';
import { quotaPaceRule } from './quota-rules.js';

const HOUR = 3_600_000;
const resetIn = (ms: number) => Math.round((FIXTURE_NOW + ms) / 1000);

describe('windowPace', () => {
  it('projects when a window runs dry at the average rate so far', () => {
    // 50% used one hour into five: one more hour to empty, four to reset.
    const pace = windowPace(
      { used_percentage: 50, resets_at: resetIn(4 * HOUR) },
      FIVE_HOUR_WINDOW_MS,
      FIXTURE_NOW,
    );
    expect(pace?.elapsed).toBeCloseTo(20);
    expect(pace?.delta).toBeCloseTo(30);
    expect(pace?.msToExhaustion).toBeCloseTo(HOUR);
    expect(pace?.exhaustsBeforeReset).toBe(true);
  });

  it('is on pace when use trails time', () => {
    const pace = windowPace(
      { used_percentage: 30, resets_at: resetIn(2 * HOUR) },
      FIVE_HOUR_WINDOW_MS,
      FIXTURE_NOW,
    );
    expect(pace?.exhaustsBeforeReset).toBe(false);
  });

  it('says nothing in the first tenth of a window, where one request is noise', () => {
    const pace = windowPace(
      { used_percentage: 8, resets_at: resetIn(4.8 * HOUR) },
      FIVE_HOUR_WINDOW_MS,
      FIXTURE_NOW,
    );
    expect(pace).toBeNull();
  });

  it('says nothing for a reset time it cannot place in the window', () => {
    expect(
      windowPace({ used_percentage: 50, resets_at: 0 }, FIVE_HOUR_WINDOW_MS, FIXTURE_NOW),
    ).toBeNull();
    expect(
      windowPace(
        { used_percentage: 50, resets_at: resetIn(9 * 24 * HOUR) },
        SEVEN_DAY_WINDOW_MS,
        FIXTURE_NOW,
      ),
    ).toBeNull();
  });

  it('reports a spent window as already dry', () => {
    const pace = windowPace(
      { used_percentage: 100, resets_at: resetIn(HOUR) },
      FIVE_HOUR_WINDOW_MS,
      FIXTURE_NOW,
    );
    expect(pace?.msToExhaustion).toBe(0);
    expect(pace?.exhaustsBeforeReset).toBe(true);
  });
});

describe('quotaPaceRule', () => {
  const rule = quotaPaceRule(DEFAULT_THRESHOLDS);

  it('warns before the window fills when the pace would empty it early', () => {
    const finding = rule.evaluate(
      makeSnapshot({
        input: {
          rate_limits: { five_hour: { used_percentage: 50, resets_at: resetIn(4 * HOUR) } },
        },
      }),
    );
    expect(finding?.severity).toBe('warn');
    expect(finding?.title).toBe('5h pace +30%');
    expect(finding?.advice).toBe(
      '5h quota runs dry in 1h, before its reset in 4h - switch to sonnet now',
    );
  });

  it('judges the week the same way', () => {
    // 60% used two days into seven: dry in about 1.3 more days, reset in five.
    const finding = rule.evaluate(
      makeSnapshot({
        input: {
          rate_limits: { seven_day: { used_percentage: 60, resets_at: resetIn(5 * 24 * HOUR) } },
        },
      }),
    );
    expect(finding?.title.startsWith('7d pace')).toBe(true);
  });

  it('stays quiet once the fill rule has spoken', () => {
    const finding = rule.evaluate(
      makeSnapshot({
        input: {
          rate_limits: { five_hour: { used_percentage: 85, resets_at: resetIn(3 * HOUR) } },
        },
      }),
    );
    expect(finding).toBeNull();
  });

  it('stays quiet on pace and without quota data', () => {
    expect(
      rule.evaluate(
        makeSnapshot({
          input: {
            rate_limits: { five_hour: { used_percentage: 20, resets_at: resetIn(2 * HOUR) } },
          },
        }),
      ),
    ).toBeNull();
    const noLimits = makeSnapshot();
    expect(
      rule.evaluate({ ...noLimits, input: { ...noLimits.input, rate_limits: undefined } }),
    ).toBeNull();
  });
});

describe('costVelocityRule on a subscription', () => {
  const rule = costVelocityRule(DEFAULT_THRESHOLDS);
  // $0.77 in one minute: $46/h at list price, far above the threshold.
  const expensive = { cost: { total_cost_usd: 0.77, total_duration_ms: 60_000 } };

  it('is silent when the payload carries rate limits: the bill is flat', () => {
    const finding = rule.evaluate(
      makeSnapshot({
        input: {
          ...expensive,
          rate_limits: { five_hour: { used_percentage: 3, resets_at: resetIn(4 * HOUR) } },
        },
      }),
    );
    expect(finding).toBeNull();
  });

  it('still warns an API-key user, who pays per token', () => {
    const base = makeSnapshot({ input: expensive });
    const finding = rule.evaluate({ ...base, input: { ...base.input, rate_limits: undefined } });
    expect(finding?.ruleId).toBe('cost-velocity');
  });
});
