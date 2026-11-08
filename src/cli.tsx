import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { render } from "ink";
import { CONFIG_PATH, loadConfig } from "./config.ts";

// Secrets live in ~/.config/alto/.env: outside the repo, and not exported to every shell.
const envFile = join(dirname(CONFIG_PATH), ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
import * as rex from "./rex.ts";
import { readState, writeState } from "./state.ts";
import { App } from "./ui/App.tsx";

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** One alto per machine: a second launch brings the running one to the front instead. */
async function claimInstance(): Promise<boolean> {
  const state = readState();
  const prev = state.instance;
  if (prev && prev.pid !== process.pid && isAlive(prev.pid)) {
    await rex.jumpTo(prev.sessionId, undefined, prev.blockId).catch((e: Error) => console.error(e.message));
    console.log("alto is already running — jumped to it.");
    return false;
  }
  const blockId = rex.currentBlock();
  const sessionId = rex.currentSession();
  if (blockId && sessionId) {
    state.instance = { blockId, sessionId, pid: process.pid };
    writeState(state);
    // The ctrl+0 "back to alto" binding finds this pane by its label.
    await rex.renameBlock(sessionId, blockId, "alto").catch(() => {});
    // Rex's sidebar shows the tab label, else the terminal title, else "<process> <cwd>" ("tsx ~").
    await rex.labelWindowOf(sessionId, blockId, "Alto").catch(() => {});
  }
  process.stdout.write("\x1b]2;Alto\x07"); // OSC 2: terminal title, for non-Rex terminals too
  return true;
}

if (await claimInstance()) {
  const config = loadConfig();
  const { waitUntilExit } = render(<App config={config} />, { alternateScreen: true, exitOnCtrlC: false });
  await waitUntilExit();
  const state = readState();
  if (state.instance?.pid === process.pid) {
    delete state.instance;
    writeState(state);
  }
}
