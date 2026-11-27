import { readFile } from 'node:fs/promises';
import { freemem, platform, totalmem } from 'node:os';
import type { SystemMemory } from '@cct/core';
import { BUDGETS, withBudget, withFallback } from '../budget.js';

/**
 * Reads the memory of the machine Claude Code is running on.
 *
 * On Linux this parses `/proc/meminfo`, which is the only source that exposes
 * both `MemAvailable` and swap. On Windows `os.freemem()` is a fair estimate of
 * available memory, though it has no notion of swap, so swap is reported as
 * absent rather than guessed.
 *
 * On macOS, and anything else, nothing is reported. There `os.freemem()` counts
 * only pages that are entirely unused, leaving out the large inactive and cached
 * share the system hands back on demand, so a healthy Mac with 16 GiB shows a
 * few hundred megabytes "free". A number that raises a false alarm is worse than
 * no number at all.
 */

const KIB = 1024;

/** Parses `/proc/meminfo`. Returns `null` when the fields that matter are missing. */
export function parseMeminfo(text: string): SystemMemory | null {
  const fields = new Map<string, number>();
  for (const line of text.split('\n')) {
    const match = /^(\w+):\s+(\d+)\s*kB/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      fields.set(match[1], Number(match[2]) * KIB);
    }
  }

  const total = fields.get('MemTotal');
  // Kernels before 3.14 lack MemAvailable; free + cache is the usual approximation.
  const available =
    fields.get('MemAvailable') ??
    sumIfPresent(fields.get('MemFree'), fields.get('Cached'), fields.get('Buffers'));
  if (total === undefined || available === undefined) return null;

  const swapTotal = fields.get('SwapTotal') ?? 0;
  const swapFree = fields.get('SwapFree') ?? swapTotal;

  return {
    total,
    available: Math.min(available, total),
    swapTotal,
    swapUsed: Math.max(0, swapTotal - swapFree),
  };
}

function sumIfPresent(...values: (number | undefined)[]): number | undefined {
  if (values.some((value) => value === undefined)) return undefined;
  return values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

function portableMemory(): SystemMemory {
  return { total: totalmem(), available: freemem(), swapTotal: 0, swapUsed: 0 };
}

export async function collectSystemMemory(): Promise<SystemMemory | null> {
  const os = platform();
  if (os === 'win32') return withFallback(() => Promise.resolve(portableMemory()), null);
  if (os !== 'linux') return null;

  return withBudget(
    withFallback(async () => {
      const text = await readFile('/proc/meminfo', 'utf8');
      return parseMeminfo(text);
    }, null),
    BUDGETS.memory,
    null,
  );
}
