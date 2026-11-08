import { render } from "ink";
import { loadConfig } from "./config.ts";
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
  }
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
