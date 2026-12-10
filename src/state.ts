import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
};

type State = {
  launches: Record<string, Launch>;
  /** Paused issue ID → when it was paused. Its pane is closed and it sits in the Paused section until resumed. */
  paused?: Record<string, string>;
  /** PR URL → when alto sent its agent to fix merge conflicts (autoFixConflicts). Cleared once the PR is mergeable again. */
  conflictFixes?: Record<string, string>;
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

export function writeState(state: State) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(FILE, JSON.stringify(state, null, 2) + "\n");
}

export function saveLaunch(launch: Launch) {
  const s = readState();
  s.launches[launch.issue] = launch;
  writeState(s);
}

/** Adds a repo to the repos an issue's agent made worktrees in; no-op for issues alto didn't launch. */
export function recordRepo(issue: string, repo: string) {
  const s = readState();
  const l = s.launches[issue];
  if (!l || l.repos?.includes(repo)) return;
  l.repos = [...(l.repos ?? []), repo];
  writeState(s);
}

export function markClosed(issue: string) {
  const s = readState();
  const l = s.launches[issue];
  if (!l) return;
  l.closedAt = new Date().toISOString();
  writeState(s);
}

/** Adds PR URLs to a launch's opened reviews; no-op for issues alto didn't launch. */
export function markReviewOpened(issue: string, prs: string[]) {
  const s = readState();
  const l = s.launches[issue];
  if (!l) return;
  const next = [...new Set([...(l.reviewsOpened ?? []), ...prs])];
  if (next.length === l.reviewsOpened?.length) return;
  l.reviewsOpened = next;
  writeState(s);
}

export function clearKeepOpen(issues: string[]) {
  const s = readState();
  const hits = issues.filter((id) => s.launches[id]?.keepOpen);
  if (!hits.length) return;
  for (const id of hits) delete s.launches[id]!.keepOpen;
  writeState(s);
}

/** Records each open launch's Linear status; drops it when the issue left the fetched list. Writes only on change. */
export function syncStatuses(statuses: Map<string, { name: string; color?: string }>) {
  const s = readState();
  let changed = false;
  for (const l of Object.values(s.launches)) {
    if (l.closedAt) continue;
    const next = statuses.get(l.issue);
    if (l.status?.name === next?.name && l.status?.color === next?.color) continue;
    if (next) l.status = next;
    else delete l.status;
    changed = true;
  }
  if (changed) writeState(s);
}

export const pausedIssues = () => new Set(Object.keys(readState().paused ?? {}));

export function setPaused(ids: string[], paused: boolean) {
  const s = readState();
  const map = { ...s.paused };
  for (const id of ids) {
    if (paused) map[id] ??= new Date().toISOString();
    else delete map[id];
  }
  s.paused = map;
  writeState(s);
}

export const conflictFixes = () => readState().conflictFixes ?? {};

export function markConflictFix(pr: string) {
  const s = readState();
  s.conflictFixes = { ...s.conflictFixes, [pr]: new Date().toISOString() };
  writeState(s);
}

/** Forgets these PRs' fixes, so a later conflict on them is fixed again. Writes only on change. */
export function clearConflictFixes(prs: string[]) {
  const s = readState();
  const hits = prs.filter((p) => s.conflictFixes?.[p]);
  if (!hits.length) return;
  for (const p of hits) delete s.conflictFixes![p];
  writeState(s);
}
