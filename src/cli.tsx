import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { render } from "ink";
import { CONFIG_PATH, configuredProjects, loadConfig } from "./config.ts";

// Secrets live in ~/.config/alto/.env: outside the repo, and not exported to every shell.
const envFile = join(dirname(CONFIG_PATH), ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
import * as rex from "./rex.ts";
import { readState, updateState } from "./state.ts";
import { isHeadless, runHeadless } from "./headless.ts";
import type { InitResult } from "./ui/InitView.tsx";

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
    updateState((s) => {
      s.instance = { blockId, sessionId, pid: process.pid };
    });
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

/** `alto worktree <repo>`: in a folder-of-repos project, make the issue's worktree in one repo and print its path. Run by the agent. */
async function worktreeCommand(args: string[]) {
  const { addRepoWorktree } = await import("./launch.ts");
  const id = process.env.ALTO_ISSUE?.toUpperCase();
  if (!args[0]) throw new Error("Usage: alto worktree <repo name or path>");
  if (!id) throw new Error("ALTO_ISSUE isn't set: run this from an agent pane alto launched");
  console.log(await addRepoWorktree(loadConfig(), id, args[0]));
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

/**
 * The setup screen; true once it wrote the config. A check's fix (`gh auth login`) may need the terminal, so the
 * screen closes to run it here, then opens again and rechecks.
 */
async function initCommand(): Promise<InitResult> {
  await (await import("./ui/palette.ts")).detectTerminalPalette();
  const { InitView } = await import("./ui/InitView.tsx");
  const { execa } = await import("execa");
  let result: InitResult = { wrote: false };
  for (;;) {
    let fix: string | undefined;
    const view = <InitView existing={configuredProjects()} onDone={(r) => (result = r)} onFix={(cmd) => (fix = cmd)} />;
    const { waitUntilExit } = render(view, { alternateScreen: true, exitOnCtrlC: false });
    await waitUntilExit();
    if (!fix) break;
    console.log(`$ ${fix}`);
    const r = await execa("sh", ["-c", fix], { stdio: "inherit", reject: false });
    console.log(r.exitCode === 0 ? "\nDone. Back to setup…" : `\nExited ${r.exitCode}. Back to setup…`);
    await new Promise((res) => setTimeout(res, 1200));
  }
  if (!result.open) console.log(result.wrote ? `Saved ${CONFIG_PATH}` : "Setup cancelled; nothing written.");
  return result;
}

/** `alto doctor`: print each prerequisite and the fix for anything missing; exits 1 when a required one fails. */
async function doctorCommand() {
  const { styleText } = await import("node:util");
  const { linear, runChecks } = await import("./checks.ts");
  const { refreshLatest, updateNotice } = await import("./update.ts");
  const [checks, latest] = await Promise.all([Promise.all([runChecks(), linear()]).then((c) => c.flat()), refreshLatest(true)]);
  for (const c of checks) {
    const mark = c.ok ? styleText("green", "✓") : c.required ? styleText("red", "✗") : styleText("yellow", "!");
    console.log(`${mark} ${c.name.padEnd(12)} ${styleText("dim", c.detail)}`);
    const pad = " ".repeat(15);
    if (!c.ok && c.off) console.log(`${pad}${styleText("dim", `Off without it: ${c.off}`)}`);
    if (!c.ok && c.fix) console.log(`${pad}${styleText("dim", "Fix:")} ${c.fix}`);
    if (!c.ok && c.or) console.log(`${pad}${styleText("dim", "Or:")} ${c.or}`);
  }
  const notice = updateNotice(latest);
  if (notice) console.log(`\n${styleText("yellow", notice)}`);
  if (checks.some((c) => !c.ok && c.required)) process.exitCode = 1;
}

/** The main screen. `launch`: an issue to launch once issues load (setup's first agent). */
async function appCommand(launch?: string) {
  if (!(await claimInstance())) return;
  const config = loadConfig();
  (await import("./telemetry.ts")).sendLaunched();
  const stopWatching = (await import("./init.ts")).watchRexKeys();
  await (await import("./ui/palette.ts")).detectTerminalPalette();
  const { App } = await import("./ui/App.tsx");
  let upgraded = false;
  // `U` closes the screen so npm's output shows here. A failed install reopens this version.
  for (;;) {
    let upgrade = false;
    const app = <App config={config} launch={launch} onUpgrade={() => (upgrade = true)} />;
    const { waitUntilExit } = render(app, { alternateScreen: true, exitOnCtrlC: false });
    await waitUntilExit();
    launch = undefined;
    if (!upgrade) break;
    upgraded = await runUpgrade();
    if (upgraded) break;
  }
  stopWatching();
  updateState((s) => {
    if (s.instance?.pid !== process.pid) return false;
    delete s.instance;
  });
  if (upgraded) await relaunch();
}

/** `npm i -g …@latest` in the terminal; true when it succeeded. */
async function runUpgrade(): Promise<boolean> {
  const { execa } = await import("execa");
  const { UPGRADE_CMD } = await import("./update.ts");
  console.log(`$ ${UPGRADE_CMD}`);
  const r = await execa("sh", ["-c", UPGRADE_CMD], { stdio: "inherit", reject: false });
  if (r.exitCode === 0) return true;
  console.log(`\nUpdate failed (exit ${r.exitCode}). Back to alto…`);
  await new Promise((res) => setTimeout(res, 2500));
  return false;
}

/** Start the freshly installed alto in this terminal. Node can't exec, so it runs as a child that this process waits on. */
async function relaunch() {
  const { execa } = await import("execa");
  // The new bundle is at the same path. Its raw-mode input means ctrl+c reaches it as a key, not a signal to us.
  // Ink left our stdin reading the terminal: stop, or this process swallows the child's keys.
  process.stdin.pause();
  const r = await execa(process.execPath, [process.argv[1]!], { stdio: "inherit", reject: false });
  process.exitCode = r.exitCode ?? 0;
}

const HELP = `alto: Linear-driven command center for Rex and Claude Code

Usage: alto [command]

Commands:
  (none)                 Open alto (runs init first when there's no config)
  init                   Set up or change projects, then launch an agent
  doctor                 Check requirements; exits 1 when a required one fails
  log [day|week|month] [YYYY-MM-DD] [--facts] [--rewrite] [--signoff]
                         Print a work log

Agent commands (for scripts and agents; --json prints one JSON object):
  agents                 List open issue agents and their state
  ls                     List my open issues with agent state and pauses
  send <ISSUE-ID> "<text>"
                         Type a message into the issue's Claude pane (or pipe it in)
  launch <ISSUE-ID> [--bg] [--split] [--task "<text>"]
                         Start the issue's agent, resuming a paused or finished
                         one; focuses it when open. --task replaces the prompt
  resume <ISSUE-ID> [--bg] [--split] [--task "<text>"]
                         Reopen the issue's last Claude conversation
  pause <ISSUE-ID>       Close the agent's pane and move the issue to Paused
  close <ISSUE-ID> [agent block ID]
                         Close an issue's agent and clean up its worktree
  merge <ISSUE-ID>       Merge the issue's PRs
  tail <ISSUE-ID> [-n N] Print the last N turns of the agent's conversation
  questions [--wait]     List agents' open multiple-choice questions; --wait
                         blocks until a new one opens
  answer <QUESTION-ID> "<answer>" ["<answer>" …]
                         Answer one, with an argument per question
  reviews [--wait]       List agents' PRs ready to review (checks pass, no
                         conflicts); --wait blocks until a new one is
  review <ISSUE-ID> [PR URL]
                         Open the issue's PR in a split beside the captain
  needs [--wait]         List agents that need you for anything else: a prompt,
                         an error, a PR that isn't ready, or a stop without
                         one; --wait blocks until a new one does
  project ["<name>"] [--team KEY]
                         Print a Linear project's details and open issues, or
                         list the projects in alto
  file "<title>" [-d "<description>" | -d -] [--parent ID] [--team KEY] [--project NAME] [--label NAME] [--backlog]
                         File an issue in the agent's team and project (or
                         --team/--project); -d - reads the description from stdin
  edit <ISSUE-ID> [--title "<title>"] [-d "<description>" | -d -]
                         Retitle an issue or replace its description
  comment <ISSUE-ID> "<text>"
                         Comment on an issue (or pipe the Markdown in)
  new "<name>" [--team KEY] [--folder PATH] [--session NAME] [--no-github]
                         Add a project, creating its folder, private GitHub
                         repo and Linear project where they're missing
  captain [--bg]         Open the captain, a Claude Code tab that relays between
                         you and your agents; focuses it when open
  pause, close, merge and new ask y/N; without a terminal they need --yes.

Other commands:
  worktree <repo>        Make the issue's worktree in a repo of a folder project
                         and print its path (agents run this; needs ALTO_ISSUE)
  preview <worktree>     Print the worktree's running preview URL
  review-url <PR URL>    Print the PR's Linear review page
  login                  Sign in to Linear through its MCP server
  logout                 Sign out of Linear
  telemetry [status|enable|disable]
                         Show or change anonymous usage telemetry

Options:
  -h, --help             Show this help
  -v, --version          Show the version

Docs: https://github.com/milesquarecomputerco/alto#readme`;

const arg = process.argv[2];
if (arg === "-h" || arg === "--help" || arg === "help") console.log(HELP);
else if (arg === "-v" || arg === "-V" || arg === "--version") {
  const { currentVersion, updateNotice } = await import("./update.ts");
  console.log(currentVersion());
  const notice = updateNotice();
  if (notice) console.log(notice);
} else if (process.argv[2] === "init") {
  const r = await initCommand();
  if (r.open) await appCommand(r.open.launch);
}
else if (process.argv[2] === "doctor") await doctorCommand();
else if (process.argv[2] === "telemetry") (await import("./telemetry.ts")).telemetryCommand(process.argv[3]);
else if (process.argv[2] === "log") await logCommand(process.argv.slice(3));
else if (isHeadless(arg)) await runHeadless(arg, process.argv.slice(3));
else if (process.argv[2] === "worktree") await worktreeCommand(process.argv.slice(3)).catch((e: Error) => {
    process.exitCode = 1;
    console.error(e.message);
  });
// The PermissionRequest hook alto gives its agents and the captain (launch.ts).
else if (process.argv[2] === "question-hook") await (await import("./questions.ts")).questionHook(Number(process.argv[3]), process.argv.includes("--captain"));
else if (process.argv[2] === "preview") await previewCommand(process.argv.slice(3));
// For Rex's cmd+shift+m in the captain's tab.
else if (process.argv[2] === "merge-review") await (await import("./headless.ts")).mergeReviewCommand();
// For Rex's cmd+shift+r: prints a GitHub PR's Linear review page, or nothing when Linear hasn't synced it.
else if (process.argv[2] === "review-url") {
  const { linearReviewUrl } = await import("./linear.ts");
  const review = await linearReviewUrl(process.argv[3] ?? "").catch(() => undefined);
  if (review) console.log(review);
} else if (process.argv[2] === "login") {
  // Not a terminal readline: that would take ctrl+c from the terminal, and pasting a URL needs no line editing.
  const readline = await import("node:readline");
  let rl: import("node:readline").Interface | undefined;
  const readLine = () => new Promise<string>((res) => (rl ??= readline.createInterface({ input: process.stdin, terminal: false })).once("line", res));
  try {
    await (await import("./linear-mcp.ts")).login(console.log, readLine);
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    rl?.close();
  }
}
else if (process.argv[2] === "logout") {
  await (await import("./linear-mcp.ts")).logout();
  console.log("Signed out of Linear.");
} else if (existsSync(CONFIG_PATH)) await appCommand();
else {
  const r = await initCommand();
  if (r.open) await appCommand(r.open.launch);
}
