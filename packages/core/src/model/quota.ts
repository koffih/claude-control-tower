import type { RateLimitWindow, RateLimits } from '../contract/status-input.js';
import { millisUntilReset } from './metrics.js';

/**
 * Quota pacing for subscribers.
 *
 * Claude Code reports how full each rate-limit window is, never how fast it is
 * filling. A 5-hour window at 40% with four hours to go is comfortable; the same
 * 40% twenty minutes after it opened will run dry long before it resets. Pace is
 * the number that tells those two apart, and it is the only one that can justify
 * advice to change model before a limit interrupts the work.
 *
 * Everything here is a pure function of the payload and the clock.
 */

export const FIVE_HOUR_WINDOW_MS = 5 * 3_600_000;
export const SEVEN_DAY_WINDOW_MS = 7 * 24 * 3_600_000;

export interface WindowPace {
  /** Share of the window already used, in [0, 100]. */
  readonly used: number;
  /** Share of the window's duration already elapsed, in [0, 100]. */
  readonly elapsed: number;
  /** `used - elapsed`: positive means spending faster than an even pace. */
  readonly delta: number;
  /** Milliseconds until the window resets. */
  readonly msToReset: number;
  /**
   * Milliseconds until the window is spent at the average rate so far, or `null`
   * when nothing has been spent yet. Zero when it already is.
   */
  readonly msToExhaustion: number | null;
  /** True when, at the rate so far, the window runs out before it resets. */
  readonly exhaustsBeforeReset: boolean;
}

/**
 * Pace of one window, or `null` when too little of it has elapsed to say.
 *
 * Early in a window the average rate is dominated by the first request: one big
 * turn ten minutes in extrapolates to a fantasy. The window must have run for at
 * least `minElapsedShare` of its length before a projection is offered.
 */
export function windowPace(
  window: RateLimitWindow,
  windowMs: number,
  now: number,
  minElapsedShare = 0.1,
): WindowPace | null {
  const msToReset = millisUntilReset(window, now);
  if (window.resets_at <= 0 || msToReset > windowMs) return null;

  const elapsedMs = windowMs - msToReset;
  if (elapsedMs < windowMs * minElapsedShare) return null;

  const used = Math.min(100, Math.max(0, window.used_percentage));
  const elapsed = (elapsedMs / windowMs) * 100;

  let msToExhaustion: number | null = null;
  if (used >= 100) msToExhaustion = 0;
  else if (used > 0) msToExhaustion = ((100 - used) / used) * elapsedMs;

  return {
    used,
    elapsed,
    delta: used - elapsed,
    msToReset,
    msToExhaustion,
    exhaustsBeforeReset: msToExhaustion !== null && msToExhaustion < msToReset,
  };
}

/** Whether the session is on a subscription that reports rate limits. */
export function hasRateLimits(limits: RateLimits | undefined): boolean {
  return limits?.five_hour !== undefined || limits?.seven_day !== undefined;
}
