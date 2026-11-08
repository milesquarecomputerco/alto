import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./config.ts";

export type Launch = {
  issue: string;
  sessionId: string;
  windowId: string;
  blockId: string;
  worktree: string;
  launchedAt: string;
};

type State = { launches: Record<string, Launch>; instance?: { blockId: string; sessionId: string; pid: number } };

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
