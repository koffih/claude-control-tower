import type { StatusInput } from '../contract/status-input.js';

/**
 * Everything the tower knows at one instant.
 *
 * A snapshot is the single input to rendering and to the health engine. It is a
 * plain, fully-resolved value: assembling it is the collectors' job, reasoning
 * about it is the domain's. Keeping that seam sharp is what lets every rule in
 * `health/` be tested with a literal object and no filesystem in sight.
 */
export interface SessionSnapshot {
  /** The verbatim payload Claude Code handed us. */
  readonly input: StatusInput;
  /** Repository state, or `null` when we are not inside a git repo. */
  readonly git: GitState | null;
  /** Facts derived from the session transcript. `null` when it could not be read in budget. */
  readonly transcript: TranscriptState | null;
  /** Wall-clock instant the snapshot was taken, in epoch milliseconds. */
  readonly now: number;
  /** Terminal geometry, read from the COLUMNS/LINES environment variables. */
  readonly terminal: TerminalGeometry;
  /** Memory of the machine the session runs on. `null` when it could not be read. */
  readonly system: SystemMemory | null;
  /** The Claude account this session is signed in with. `null` when it could not be read. */
  readonly account: AccountIdentity | null;
}

/**
 * The Claude account Claude Code is signed in with.
 *
 * Read from Claude Code's own config file, because the status line payload does
 * not carry it. Someone who switches between several accounts needs to know at
 * a glance which one is being billed, before the wrong quota runs out.
 */
export interface AccountIdentity {
  readonly email: string | null;
  readonly displayName: string | null;
  readonly organizationName: string | null;
}

/**
 * The label to show for an account.
 *
 * A user-chosen label wins, matched on the email address (case ignored), then on
 * the organization name. Otherwise the part of the email before the at sign:
 * never the full address, which is long and private enough to stay off a screen
 * that may be shared. The display name comes last, only when there is no email,
 * because it names the person, not the account: someone with several accounts
 * usually has the same first name on all of them, which tells them apart not at all.
 */
export function accountLabel(
  account: AccountIdentity,
  labels: Readonly<Record<string, string>> = {},
): string | null {
  const byKey = new Map(Object.entries(labels).map(([key, value]) => [key.toLowerCase(), value]));
  for (const key of [account.email, account.organizationName]) {
    if (key === null) continue;
    const label = byKey.get(key.toLowerCase());
    if (label !== undefined && label.trim() !== '') return label.trim();
  }
  if (account.email !== null) {
    const local = account.email.split('@')[0] ?? '';
    if (local !== '') return local;
  }
  if (account.displayName !== null && account.displayName.trim() !== '') {
    return account.displayName.trim();
  }
  return null;
}

/**
 * Memory of the host running Claude Code, in bytes.
 *
 * `available` is the kernel's estimate of what a new process can get without
 * swapping (`MemAvailable` on Linux), which is the number that predicts trouble.
 * `free` would be misleading: Linux keeps almost all idle memory busy as cache.
 */
export interface SystemMemory {
  readonly total: number;
  readonly available: number;
  /** Zero when the machine has no swap configured. */
  readonly swapTotal: number;
  readonly swapUsed: number;
}

/** Share of RAM still available, in [0, 100]. */
export function memoryAvailablePercentage(memory: SystemMemory): number {
  return memory.total === 0 ? 100 : (memory.available / memory.total) * 100;
}

/** Share of swap in use, in [0, 100]. Zero when there is no swap. */
export function swapUsedPercentage(memory: SystemMemory): number {
  return memory.swapTotal === 0 ? 0 : (memory.swapUsed / memory.swapTotal) * 100;
}

export interface TerminalGeometry {
  readonly columns: number;
  readonly rows: number;
}

export interface GitState {
  /** Branch name, or `null` when HEAD is detached. */
  readonly branch: string | null;
  /** Short SHA of HEAD. `null` in a repository with no commits yet. */
  readonly head: string | null;
  readonly staged: number;
  readonly modified: number;
  readonly untracked: number;
  readonly conflicted: number;
  /** Commits ahead of the upstream branch. `null` when no upstream is configured. */
  readonly ahead: number | null;
  readonly behind: number | null;
  /** Epoch milliseconds of the last commit. `null` when there are no commits. */
  readonly lastCommitAt: number | null;
  /** True while a merge, rebase, cherry-pick or bisect is in progress. */
  readonly operationInProgress: GitOperation | null;
}

export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect';

/**
 * Facts read from the session transcript.
 *
 * Every figure here describes a **sampling window** — the tail of the transcript —
 * not the session as a whole. Reading a multi-megabyte transcript in full on
 * every render is not affordable, so the collector reads only the end of it. The
 * naming reflects that honestly, because a number labelled "total" that is not
 * one is worse than no number at all.
 */
export interface TranscriptState {
  /** Sidechain (subagent) turns seen in the sampled window. */
  readonly subagentTurns: number;
  /** Distinct subagent conversations seen in the sampled window. */
  readonly recentSubagents: number;
  /** Token counts summed over the sampled window. */
  readonly cumulative: CumulativeTokens;
  /** Samples used to compute burn rate, oldest first. */
  readonly usageTimeline: readonly UsageSample[];
}

export interface CumulativeTokens {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheCreation: number;
}

export interface UsageSample {
  readonly at: number;
  readonly contextTokens: number;
}

/** Total tokens billed as input, including both cache paths. */
export function totalInputTokens(tokens: CumulativeTokens): number {
  return tokens.input + tokens.cacheRead + tokens.cacheCreation;
}

/**
 * Share of input tokens served from cache, in [0, 1].
 *
 * A high ratio is the single clearest sign that a long session is still cheap;
 * a collapsing ratio usually means the context was just invalidated.
 */
export function cacheHitRatio(tokens: CumulativeTokens): number {
  const total = totalInputTokens(tokens);
  return total === 0 ? 0 : tokens.cacheRead / total;
}
