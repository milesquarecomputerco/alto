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
  worktree: string;
  launchedAt: string;
  /** Claude Code session ID, passed as --session-id so a finished issue can be resumed later */
  claudeSession?: string;
  /** Set when alto closed the agent's pane because the issue was finished */
  closedAt?: string;
  /** Set when alto removed the issue's worktree after it finished; resume recreates it */
  worktreeRemovedAt?: string;
  /** Opened on an already finished issue, so autoclose leaves it open. Cleared if the issue reopens. */
  keepOpen?: boolean;
};

type State = {
  launches: Record<string, Launch>;
  /** Paused issue ID → when it was paused. Its pane is closed and it sits in the Paused section until resumed. */
  paused?: Record<string, string>;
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

export function markClosed(issue: string) {
  const s = readState();
  const l = s.launches[issue];
  if (!l) return;
  l.closedAt = new Date().toISOString();
  writeState(s);
}

export function clearKeepOpen(issues: string[]) {
  const s = readState();
  const hits = issues.filter((id) => s.launches[id]?.keepOpen);
  if (!hits.length) return;
  for (const id of hits) delete s.launches[id]!.keepOpen;
  writeState(s);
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
