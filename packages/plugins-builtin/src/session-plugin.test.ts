import { makeSnapshot } from '@cct/core';
import { icon, Styler, themeByName, detectCapabilities, stripAnsi } from '@cct/render';
import type { SegmentContext } from '@cct/plugin-sdk';
import type { IconName } from '@cct/render';
import { describe, expect, it } from 'vitest';
import { createSessionPlugin } from './session-plugin.js';

const capabilities = detectCapabilities({
  COLUMNS: '120',
  LINES: '40',
  TERM: 'xterm-256color',
  CCT_GLYPHS: 'unicode',
});

function renderAccount(snapshot = makeSnapshot(), labels: Record<string, string> = {}) {
  const segment = createSessionPlugin(labels).segments.find((s) => s.id === 'account');
  if (segment === undefined) throw new Error('account segment missing');
  const context = {
    snapshot,
    health: { findings: [], severity: 'ok' },
    theme: themeByName('tower-dark'),
    styler: new Styler(capabilities),
    capabilities,
    glyphs: capabilities.glyphs,
    icon: (name: IconName) => icon(name, capabilities.glyphs),
  } as unknown as SegmentContext;
  const out = segment.render(context);
  return out === null ? null : stripAnsi(out);
}

describe('account segment', () => {
  it('comes first on the identity line', () => {
    expect(createSessionPlugin().segments[0].id).toBe('account');
  });

  it('shows the email name by default, not the display name', () => {
    expect(
      renderAccount(
        makeSnapshot({ account: { email: 'ada.work@example.com', displayName: 'Ada' } }),
      ),
    ).toBe('● ada.work');
  });

  it('shows the label the user chose for that email', () => {
    expect(renderAccount(makeSnapshot(), { 'ada@example.com': 'Client' })).toBe('● Client');
  });

  it('draws nothing when no account could be read', () => {
    expect(renderAccount(makeSnapshot({ account: null }))).toBeNull();
  });
});
