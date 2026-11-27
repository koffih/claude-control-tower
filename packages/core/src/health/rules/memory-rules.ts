import { memoryAvailablePercentage, swapUsedPercentage } from '../../model/snapshot.js';
import type { HealthThresholds } from '../thresholds.js';
import type { HealthRule } from '../types.js';

/**
 * Rules about the machine itself.
 *
 * A host that runs out of memory does not fail politely: it freezes, the network
 * stalls, SSH drops and every Claude Code session attached to that terminal dies
 * with it. Full swap is the warning sign that comes first, often hours before,
 * because it means there is no reserve left for the next large allocation.
 */

const GIB = 1024 ** 3;

/** Formats bytes as gibibytes, one decimal under 10 and none above. */
export function formatGib(bytes: number): string {
  const gib = bytes / GIB;
  return gib < 10 ? `${gib.toFixed(1)}G` : `${Math.round(gib)}G`;
}

export function memoryPressureRule(thresholds: HealthThresholds): HealthRule {
  return {
    id: 'memory-pressure',
    description: 'Warns when the machine is short of RAM or its swap is nearly full.',
    evaluate: (snapshot) => {
      const memory = snapshot.system;
      if (memory === null) return null;

      const t = thresholds.memory;
      const available = memoryAvailablePercentage(memory);
      const swap = swapUsedPercentage(memory);
      const free = formatGib(memory.available);

      const lowRam = available < t.warnAvailablePercentage;
      const criticalRam = available < t.criticalAvailablePercentage;
      const fullSwap = memory.swapTotal > 0 && swap >= t.warnSwapPercentage;
      const exhaustedSwap = memory.swapTotal > 0 && swap >= t.criticalSwapPercentage;

      if (criticalRam || (exhaustedSwap && lowRam)) {
        return {
          ruleId: 'memory-pressure',
          severity: 'critical',
          title: `RAM ${free} left`,
          advice: `only ${free} RAM left, swap ${Math.round(swap)}% - stop a heavy job now or the machine will freeze`,
        };
      }

      if (lowRam) {
        return {
          ruleId: 'memory-pressure',
          severity: 'warn',
          title: `RAM ${free} left`,
          advice: `only ${free} RAM left - do not start anything heavy, close idle services`,
        };
      }

      if (fullSwap) {
        return {
          ruleId: 'memory-pressure',
          severity: 'warn',
          title: `swap ${Math.round(swap)}%`,
          advice: `swap ${Math.round(swap)}% full, no reserve left - free memory before a heavy job`,
        };
      }

      return null;
    },
  };
}
