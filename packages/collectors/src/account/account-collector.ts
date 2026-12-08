import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AccountIdentity } from '@cct/core';
import { BUDGETS, withBudget, withFallback } from '../budget.js';

/**
 * Reads which Claude account Claude Code is signed in with.
 *
 * Claude Code keeps the signed-in account under `oauthAccount` in its config
 * file: `$CLAUDE_CONFIG_DIR/.claude.json` when that variable is set (the usual
 * way to run several accounts side by side), `~/.claude.json` otherwise. The
 * file is rewritten by `/login`, so reading it on every render follows an
 * account switch without a restart.
 *
 * Only the email, display name and organization name are kept. Nothing from the
 * file is ever written anywhere.
 */

export function accountConfigPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home = homedir(),
): string {
  const dir = env['CLAUDE_CONFIG_DIR'];
  return dir !== undefined && dir !== '' ? join(dir, '.claude.json') : join(home, '.claude.json');
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Extracts the account from the parsed config. `null` when no account is signed in. */
export function parseAccount(raw: unknown): AccountIdentity | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const oauth = (raw as Record<string, unknown>)['oauthAccount'];
  if (typeof oauth !== 'object' || oauth === null) return null;
  const record = oauth as Record<string, unknown>;

  const account: AccountIdentity = {
    email: stringOrNull(record['emailAddress']),
    displayName: stringOrNull(record['displayName']),
    organizationName: stringOrNull(record['organizationName']),
  };
  const empty =
    account.email === null && account.displayName === null && account.organizationName === null;
  return empty ? null : account;
}

export async function collectAccount(path = accountConfigPath()): Promise<AccountIdentity | null> {
  return withBudget(
    withFallback(async () => parseAccount(JSON.parse(await readFile(path, 'utf8'))), null),
    BUDGETS.account,
    null,
  );
}
