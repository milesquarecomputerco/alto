import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { render } from "ink";
import { CONFIG_PATH, configuredProjects, loadConfig } from "./config.ts";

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

/**
 * `alto close <ID> [agent block]`: close and clean up one issue after a y/N, like X in alto. Rex's cmd+shift+x runs it
 * in a popup over the agent's tab; the popup isn't in the worktree, so it outlives the panes it closes.
 */
async function closeCommand(args: string[]) {
  const { closeIssue, closePrompt, issueWorktree } = await import("./cleanup.ts");
  const { createInterface } = await import("node:readline/promises");
  const id = args[0]?.toUpperCase();
  if (!id) return console.error("Usage: alto close <ISSUE-ID> [agent block ID]");
  const config = loadConfig();
  const [tree, w] = await Promise.all([rex.snapshot(), issueWorktree(config, id).catch(() => undefined)]);
  const agentBlock = args[1] ?? readState().launches[id]?.blockId;
  const agent = tree.flatMap((s) => s.windows.flatMap((win) => win.blocks)).find((b) => b.blockId === agentBlock);
  if (!agent && !w) {
    process.exitCode = 1;
    return console.log(`${id} has no agent or worktree to close`);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${closePrompt(id, agent?.status?.state, w)} [y/N] `);
  rl.close();
  if (!/^y/i.test(answer.trim())) return console.log("Not closed.");
  console.log(await closeIssue(config, tree, id, agent?.blockId, w));
}

/** `alto preview <worktree>`: print the worktree's running preview URL. Rex's cmd+shift+b opens it beside the agent. */
async function previewCommand(args: string[]) {
  const { previewUrl } = await import("./preview.ts");
  const worktree = args[0];
  if (!worktree) return console.error("Usage: alto preview <worktree path>");
  const url = await previewUrl(loadConfig(), worktree);
  if (url) return console.log(url);
  process.exitCode = 1;
  console.error("No preview running in this worktree. Start its dev server with portless (`portless run next dev`) first.");
}

/** The setup screen; true once it wrote the config. */
async function initCommand(): Promise<boolean> {
  const { InitView } = await import("./ui/InitView.tsx");
  let wrote = false;
  const { waitUntilExit } = render(<InitView existing={configuredProjects()} onDone={(w) => (wrote = w)} />, { alternateScreen: true, exitOnCtrlC: false });
  await waitUntilExit();
  console.log(wrote ? `Saved ${CONFIG_PATH}` : "Setup cancelled; nothing written.");
  return wrote;
}

/** `alto doctor`: print each prerequisite and the fix for anything missing; exits 1 when a required one fails. */
async function doctorCommand() {
  const { styleText } = await import("node:util");
  const { linear, runChecks } = await import("./checks.ts");
  const checks = (await Promise.all([runChecks(), linear()])).flat();
  for (const c of checks) {
    const mark = c.ok ? styleText("green", "✓") : c.required ? styleText("red", "✗") : styleText("yellow", "!");
    console.log(`${mark} ${c.name.padEnd(12)} ${styleText("dim", c.detail)}`);
  }
  if (checks.some((c) => !c.ok && c.required)) process.exitCode = 1;
}

if (process.argv[2] === "init") await initCommand();
else if (process.argv[2] === "doctor") await doctorCommand();
else if (process.argv[2] === "log") await logCommand(process.argv.slice(3));
else if (process.argv[2] === "close") await closeCommand(process.argv.slice(3)).catch((e: Error) => {
    process.exitCode = 1;
    console.error(e.message);
  });
else if (process.argv[2] === "preview") await previewCommand(process.argv.slice(3));
// For Rex's cmd+shift+r: prints a GitHub PR's Linear review page, or nothing when Linear hasn't synced it.
else if (process.argv[2] === "review-url") {
  const { linearReviewUrl } = await import("./linear.ts");
  const review = await linearReviewUrl(process.argv[3] ?? "").catch(() => undefined);
  if (review) console.log(review);
} else if (process.argv[2] === "login") await (await import("./linear-mcp.ts")).login();
else if (process.argv[2] === "logout") {
  await (await import("./linear-mcp.ts")).logout();
  console.log("Signed out of Linear.");
} else if ((existsSync(CONFIG_PATH) || (await initCommand())) && (await claimInstance())) {
  const config = loadConfig();
  const stopWatching = (await import("./init.ts")).watchRexKeys();
  const { waitUntilExit } = render(<App config={config} />, { alternateScreen: true, exitOnCtrlC: false });
  await waitUntilExit();
  stopWatching();
  const state = readState();
  if (state.instance?.pid === process.pid) {
    delete state.instance;
    writeState(state);
  }
}
