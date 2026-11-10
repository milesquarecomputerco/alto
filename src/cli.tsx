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

/** `alto log [day|week|month] [YYYY-MM-DD] [--facts] [--rewrite] [--signoff]`: print a log without the UI (cron, scripts). */
async function logCommand(args: string[]) {
  const { factsFor, factsHash, factsText, loadLog, paceFor, periodOf, writeLog } = await import("./log.ts");
  const kind = (["day", "week", "month"].find((k) => args.includes(k)) ?? "day") as "day" | "week" | "month";
  const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const period = periodOf(kind, date ? new Date(`${date}T12:00`) : new Date());
  const config = loadConfig();
  const warn = (m: string) => console.error(m);
  const cached = loadLog(period);
  // --signoff writes the day's editorial overview; a rewrite of a signed-off day stays editorial.
  const editorial = kind === "day" && (args.includes("--signoff") || (args.includes("--rewrite") && cached?.style === "editorial"));
  const { days, pace } = editorial ? await paceFor(config, period, warn) : { days: await factsFor(config, period, warn), pace: "" };
  const facts = factsText(period, days);
  if (args.includes("--facts")) return console.log(editorial ? `${pace}\n\n${facts}` : facts);
  const fresh = cached && cached.hash === factsHash(facts) && !args.includes("--rewrite") && (!editorial || cached.style === "editorial");
  const log = fresh ? cached : await writeLog(config, period, days, editorial ? { pace } : undefined);
  console.log(log.text);
}

if (process.argv[2] === "log") await logCommand(process.argv.slice(3));
else if (process.argv[2] === "login") await (await import("./linear-mcp.ts")).login();
else if (process.argv[2] === "logout") {
  await (await import("./linear-mcp.ts")).logout();
  console.log("Signed out of Linear.");
} else if (await claimInstance()) {
  const config = loadConfig();
  const { waitUntilExit } = render(<App config={config} />, { alternateScreen: true, exitOnCtrlC: false });
  await waitUntilExit();
  const state = readState();
  if (state.instance?.pid === process.pid) {
    delete state.instance;
    writeState(state);
  }
}
