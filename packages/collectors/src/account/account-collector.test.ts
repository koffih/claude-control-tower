import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accountConfigPath, collectAccount, parseAccount } from './account-collector.js';

describe('parseAccount', () => {
  it('keeps the email, display name and organization name', () => {
    expect(
      parseAccount({
        oauthAccount: {
          emailAddress: 'ada@example.com',
          displayName: 'Ada',
          organizationName: 'Acme',
          accountUuid: 'not kept',
        },
      }),
    ).toEqual({ email: 'ada@example.com', displayName: 'Ada', organizationName: 'Acme' });
  });

  it('returns null when nobody is signed in', () => {
    expect(parseAccount({ projects: {} })).toBeNull();
    expect(parseAccount({ oauthAccount: {} })).toBeNull();
    expect(parseAccount(null)).toBeNull();
    expect(parseAccount('text')).toBeNull();
  });

  it('turns blank and non-string fields into null', () => {
    expect(
      parseAccount({
        oauthAccount: { emailAddress: ' ', displayName: 7, organizationName: 'Acme' },
      }),
    ).toEqual({
      email: null,
      displayName: null,
      organizationName: 'Acme',
    });
  });
});

describe('accountConfigPath', () => {
  it('follows CLAUDE_CONFIG_DIR when set', () => {
    expect(accountConfigPath({ CLAUDE_CONFIG_DIR: '/x/work' }, '/home/u')).toBe(
      join('/x/work', '.claude.json'),
    );
  });

  it('falls back to the home directory', () => {
    expect(accountConfigPath({}, '/home/u')).toBe(join('/home/u', '.claude.json'));
    expect(accountConfigPath({ CLAUDE_CONFIG_DIR: '' }, '/home/u')).toBe(
      join('/home/u', '.claude.json'),
    );
  });
});

describe('collectAccount', () => {
  it('reads the account from a real file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cct-account-'));
    const path = join(dir, '.claude.json');
    await writeFile(path, JSON.stringify({ oauthAccount: { displayName: 'Ada' } }));
    expect(await collectAccount(path)).toEqual({
      email: null,
      displayName: 'Ada',
      organizationName: null,
    });
  });

  it('returns null for a missing or malformed file instead of throwing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cct-account-'));
    expect(await collectAccount(join(dir, 'absent.json'))).toBeNull();
    const broken = join(dir, 'broken.json');
    await writeFile(broken, '{ not json');
    expect(await collectAccount(broken)).toBeNull();
  });
});
