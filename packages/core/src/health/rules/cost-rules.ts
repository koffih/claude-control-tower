import { formatCost } from '../../format/duration.js';
import { costPerHour } from '../../model/metrics.js';
import { hasRateLimits } from '../../model/quota.js';
import type { HealthThresholds } from '../thresholds.js';
import type { HealthRule } from '../types.js';

/**
 * Rules about spend.
 *
 * `cost.total_cost_usd` is a client-side estimate, so these rules speak in terms
 * of *rate* rather than absolute billing. A rate is directional advice the number
 * can support honestly; a bill is not.
 *
 * A subscriber pays a flat price: the dollar figure is what the same tokens would
 * cost on the API, not money leaving their account. Telling them that spend is
 * "running high" sends them chasing a number that bills nothing, while the thing
 * that actually stops their work, the quota, is judged by the quota rules. So the
 * rule is silent whenever the payload carries rate limits.
 */

/** Fires when the session is burning money faster than a normal working pace. */
export function costVelocityRule(thresholds: HealthThresholds): HealthRule {
  return {
    id: 'cost-velocity',
    description:
      'Warns when the session cost per hour rises above your threshold. Silent on a subscription, where quota is what runs out.',
    evaluate: (snapshot) => {
      if (hasRateLimits(snapshot.input.rate_limits)) return null;
      const rate = costPerHour(snapshot);
      if (rate === null || rate < thresholds.cost.warnUsdPerHour) return null;

      return {
        ruleId: 'cost-velocity',
        severity: 'info',
        title: `${formatCost(rate)}/h`,
        advice: 'spend is running high - a smaller model or tighter context would slow it',
      };
    },
  };
}
