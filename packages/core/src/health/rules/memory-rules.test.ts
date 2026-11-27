import { describe, expect, it } from 'vitest';
import { makeSnapshot } from '../../testing/fixtures.js';
import { DEFAULT_THRESHOLDS } from '../thresholds.js';
import { formatGib, memoryPressureRule } from './memory-rules.js';

const GIB = 1024 ** 3;
const rule = memoryPressureRule(DEFAULT_THRESHOLDS);

function memory(availableGib: number, swapUsedGib: number, swapTotalGib = 8) {
  return {
    system: {
      total: 32 * GIB,
      available: availableGib * GIB,
      swapTotal: swapTotalGib * GIB,
      swapUsed: swapUsedGib * GIB,
    },
  };
}

describe('memoryPressureRule', () => {
  it('stays silent on a healthy machine', () => {
    expect(rule.evaluate(makeSnapshot())).toBeNull();
  });

  it('stays silent when memory could not be read', () => {
    expect(rule.evaluate(makeSnapshot({ system: null }))).toBeNull();
  });

  it('warns when swap is full even with RAM to spare', () => {
    // A real freeze: 13 GiB of RAM still available, but all 8 GiB of swap in use.
    const finding = rule.evaluate(makeSnapshot(memory(13, 8)));
    expect(finding?.severity).toBe('warn');
    expect(finding?.title).toBe('swap 100%');
  });

  it('warns when RAM runs low', () => {
    const finding = rule.evaluate(makeSnapshot(memory(4, 1)));
    expect(finding?.severity).toBe('warn');
    expect(finding?.advice).toContain('4.0G');
  });

  it('is critical when RAM is nearly gone', () => {
    expect(rule.evaluate(makeSnapshot(memory(2, 0)))?.severity).toBe('critical');
  });

  it('is critical when swap is exhausted and RAM is low', () => {
    expect(rule.evaluate(makeSnapshot(memory(4, 7.9)))?.severity).toBe('critical');
  });

  it('ignores swap on a machine without any', () => {
    expect(rule.evaluate(makeSnapshot(memory(20, 0, 0)))).toBeNull();
  });
});

describe('formatGib', () => {
  it('keeps one decimal under ten and rounds above', () => {
    expect(formatGib(4.26 * GIB)).toBe('4.3G');
    expect(formatGib(13.7 * GIB)).toBe('14G');
  });
});
