import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./config.ts";

export type Launch = {
  issue: string;
  /** Linear issue URL; Rex's issue shortcuts (alto.lua) open it */
  url?: string;
  sessionId: string;
  windowId: string;
  blockId: string;
  /** The issue's worktree; for a plain folder or a folder of repos, the folder itself */
  worktree: string;
  /** The issue's git branch, for `alto worktree` */
  branch?: string;
  /** Repos in a folder of repos that `alto worktree` made a worktree in, for PR tracking and cleanup */
  repos?: string[];
  launchedAt: string;
  /** Claude Code session ID, passed as --session-id so a finished issue can be resumed later */
  claudeSession?: string;
  /** Set when alto closed the agent's pane because the issue was finished */
  closedAt?: string;
  /** Set when alto removed the issue's worktree after it finished; resume recreates it */
  worktreeRemovedAt?: string;
  /** Opened on an already finished issue, so autoclose leaves it open. Cleared if the issue reopens. */
  keepOpen?: boolean;
  /** Linear status, refreshed on each poll for alto-statusline. `color` is Linear's hex, when known. */
  status?: { name: string; color?: string };
  /** PR URLs whose Linear review page alto has opened beside the agent (autoOpenReview) */
  reviewsOpened?: string[];
  /** "local" when the issue's work lands without a PR, so cmd+shift+m (alto.lua) lands it with `alto merge` instead of merging a PR */
  land?: "local";
};

export type State = {
  launches: Record<string, Launch>;
  /** Paused issue ID → when it was paused. Its pane is closed and it sits in the Paused section until resumed. */
  paused?: Record<string, string>;
  /** PR URL → when alto sent its agent to fix merge conflicts (autoFixConflicts). Cleared once the PR is mergeable again. */
  conflictFixes?: Record<string, string>;
  /** PR URL → the head commit at which `alto reviews --wait` last reported it ready */
  reviewsOffered?: Record<string, string>;
  /** Issue → the need (needs.ts) the captain was last told about, so each is reported once */
  needsReported?: Record<string, string>;
  /** Issue whose PR was merged beside the captain with none ready after it; cleared once `alto needs --wait` reports it */
  captainMerged?: string;
  /** The PR open beside the captain, and its split. Stale once that pane is gone. */
  captainReview?: { url: string; issue: string; blockId: string };
  instance?: { blockId: string; sessionId: string; pid: number };
};

const FILE = join(STATE_DIR, "state.json");

export function readState(): State {
  if (!existsSync(FILE)) return { launches: {} };
  try {
    return { launches: {}, ...JSON.parse(readFileSync(FILE, "utf8")) };
  } catch {
    return { launches: {} };
  }
}

const LOCK = `${FILE}.lock`;
/** A lock older than this was left by a crashed process: each hold lasts milliseconds. */
const STALE_LOCK_MS = 5_000;
const sleeper = new Int32Array(new SharedArrayBuffer(4));

/** Runs `fn` holding state.json's lockfile, so alto's TUI and its CLI (`alto pause` …) never interleave read-modify-writes. */
function withLock<T>(fn: () => T): T {
  mkdirSync(STATE_DIR, { recursive: true });
  for (;;) {
    try {
      closeSync(openSync(LOCK, "wx"));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const held = statSync(LOCK, { throwIfNoEntry: false });
      if (held && Date.now() - held.mtimeMs > STALE_LOCK_MS) rmSync(LOCK, { force: true });
      else Atomics.wait(sleeper, 0, 0, 10);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(LOCK, { force: true });
  }
}

/** Temp file + rename: a reader never sees a half-written file. */
function writeState(state: State) {
  const tmp = `${FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n");
  renameSync(tmp, FILE);
}

/** Reads, changes and writes state under the lock. `fn` returns false to skip the write (nothing changed). */
export function updateState(fn: (s: State) => boolean | void) {
  withLock(() => {
    const s = readState();
    if (fn(s) !== false) writeState(s);
  });
}

export function saveLaunch(launch: Launch) {
  updateState((s) => {
    s.launches[launch.issue] = launch;
  });
}

/** Adds a repo to the repos an issue's agent made worktrees in; no-op for issues alto didn't launch. */
export function recordRepo(issue: string, repo: string) {
  updateState((s) => {
    const l = s.launches[issue];
    if (!l || l.repos?.includes(repo)) return false;
    l.repos = [...(l.repos ?? []), repo];
  });
}

export function markClosed(issue: string) {
  updateState((s) => {
    const l = s.launches[issue];
    if (!l) return false;
    l.closedAt = new Date().toISOString();
  });
}

/** Adds PR URLs to a launch's opened reviews; no-op for issues alto didn't launch. */
export function markReviewOpened(issue: string, prs: string[]) {
  updateState((s) => {
    const l = s.launches[issue];
    if (!l) return false;
    const next = [...new Set([...(l.reviewsOpened ?? []), ...prs])];
    if (next.length === l.reviewsOpened?.length) return false;
    l.reviewsOpened = next;
  });
}

export function markReviewsOffered(prs: { url: string; head: string }[]) {
  updateState((s) => {
    s.reviewsOffered = { ...s.reviewsOffered, ...Object.fromEntries(prs.map((p) => [p.url, p.head])) };
  });
}

export function setCaptainReview(review: NonNullable<State["captainReview"]>) {
  updateState((s) => {
    s.captainReview = review;
  });
}

export function markNeedsReported(needs: { issue: string; key: string }[]) {
  if (!needs.length) return;
  updateState((s) => {
    s.needsReported = { ...s.needsReported, ...Object.fromEntries(needs.map((n) => [n.issue, n.key])) };
  });
}

export function setCaptainMerged(issue: string) {
  updateState((s) => {
    s.captainMerged = issue;
  });
}

/** The merge the captain hasn't heard about, if any; clears it. */
export function takeCaptainMerged(): string | undefined {
  if (!readState().captainMerged) return undefined;
  let issue: string | undefined;
  updateState((s) => {
    issue = s.captainMerged;
    delete s.captainMerged;
  });
  return issue;
}

export function clearKeepOpen(issues: string[]) {
  updateState((s) => {
    const hits = issues.filter((id) => s.launches[id]?.keepOpen);
    if (!hits.length) return false;
    for (const id of hits) delete s.launches[id]!.keepOpen;
  });
}

/** Records each open launch's Linear status; drops it when the issue left the fetched list. Writes only on change. */
export function syncStatuses(statuses: Map<string, { name: string; color?: string }>) {
  updateState((s) => {
    let changed = false;
    for (const l of Object.values(s.launches)) {
      if (l.closedAt) continue;
      const next = statuses.get(l.issue);
      if (l.status?.name === next?.name && l.status?.color === next?.color) continue;
      if (next) l.status = next;
      else delete l.status;
      changed = true;
    }
    return changed;
  });
}

export const pausedIssues = () => new Set(Object.keys(readState().paused ?? {}));

export function setPaused(ids: string[], paused: boolean) {
  updateState((s) => {
    const map = { ...s.paused };
    for (const id of ids) {
      if (paused) map[id] ??= new Date().toISOString();
      else delete map[id];
    }
    s.paused = map;
  });
}

export const conflictFixes = () => readState().conflictFixes ?? {};

export function markConflictFix(pr: string) {
  updateState((s) => {
    s.conflictFixes = { ...s.conflictFixes, [pr]: new Date().toISOString() };
  });
}

/** Forgets these PRs' fixes, so a later conflict on them is fixed again. Writes only on change. */
export function clearConflictFixes(prs: string[]) {
  updateState((s) => {
    const hits = prs.filter((p) => s.conflictFixes?.[p]);
    if (!hits.length) return false;
    for (const p of hits) delete s.conflictFixes![p];
  });
}
