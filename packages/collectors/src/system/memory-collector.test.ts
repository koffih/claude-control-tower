import { describe, expect, it } from 'vitest';
import { collectSystemMemory, parseMeminfo } from './memory-collector.js';

const MEMINFO = `MemTotal:       32702504 kB
MemFree:         4812044 kB
MemAvailable:   14390000 kB
Buffers:          612168 kB
Cached:          8169420 kB
SwapTotal:      16777212 kB
SwapFree:       10404000 kB
`;

describe('parseMeminfo', () => {
  it('reads RAM and swap in bytes', () => {
    const memory = parseMeminfo(MEMINFO);
    expect(memory).toEqual({
      total: 32702504 * 1024,
      available: 14390000 * 1024,
      swapTotal: 16777212 * 1024,
      swapUsed: (16777212 - 10404000) * 1024,
    });
  });

  it('approximates available memory on kernels without MemAvailable', () => {
    const memory = parseMeminfo(MEMINFO.replace(/^MemAvailable.*\n/m, ''));
    expect(memory?.available).toBe((4812044 + 8169420 + 612168) * 1024);
  });

  it('reports no swap when none is configured', () => {
    const memory = parseMeminfo('MemTotal: 1000 kB\nMemAvailable: 500 kB\n');
    expect(memory?.swapTotal).toBe(0);
    expect(memory?.swapUsed).toBe(0);
  });

  it('returns null on unreadable input', () => {
    expect(parseMeminfo('garbage')).toBeNull();
  });
});

describe('collectSystemMemory', () => {
  it.runIf(process.platform === 'darwin')('reports nothing on macOS', async () => {
    expect(await collectSystemMemory()).toBeNull();
  });

  it.runIf(process.platform === 'linux')('reads the real machine', async () => {
    const memory = await collectSystemMemory();
    expect(memory).not.toBeNull();
    expect(memory?.total).toBeGreaterThan(0);
    expect(memory?.available).toBeLessThanOrEqual(memory?.total ?? 0);
  });
});
