import { describe, expect, it } from 'vitest';
import { accountLabel, type AccountIdentity } from './snapshot.js';

const account: AccountIdentity = {
  email: 'Ada@Example.com',
  displayName: 'Ada L',
  organizationName: 'Acme',
};

describe('accountLabel', () => {
  it('prefers a user label keyed by email, case ignored', () => {
    expect(accountLabel(account, { 'ada@example.com': 'Work' })).toBe('Work');
  });

  it('then a user label keyed by organization name', () => {
    expect(accountLabel(account, { Acme: 'Client' })).toBe('Client');
  });

  it('falls back to the part of the email before the at sign, never the full address', () => {
    expect(accountLabel(account, { 'other@example.com': 'Other' })).toBe('Ada');
  });

  // The regression: two accounts of one person share a display name, so showing
  // it made every account look the same.
  it('tells apart two accounts that share a display name', () => {
    const work = { ...account, email: 'ada.work@example.com' };
    const home = { ...account, email: 'ada.home@example.com' };
    expect(accountLabel(work)).not.toBe(accountLabel(home));
  });

  it('uses the display name only when there is no email', () => {
    expect(accountLabel({ ...account, email: null })).toBe('Ada L');
  });

  it('ignores a blank label', () => {
    expect(accountLabel(account, { 'ada@example.com': '  ' })).toBe('Ada');
  });

  it('returns null when there is nothing to show', () => {
    expect(accountLabel({ email: null, displayName: null, organizationName: 'Acme' })).toBeNull();
  });
});
