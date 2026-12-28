import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeBin, type Config, findBin, otherHome, STATE_DIR } from "./config.ts";
import { guidelinesText } from "./capture.ts";
import { promptArg, questionHook, settingsFlag, shellQuote } from "./launch.ts";
import { isClaude, isShell } from "./names.ts";
import { prompt, workflowStyle } from "./prompts.ts";
import * as rex from "./rex.ts";

/** Label of the captain's Rex session, tab and pane; the pane's is how alto finds it again. */
const CAPTAIN = "Captain";

/** The alto verbs the captain may run. Not `alto:*`: that would include `merge --yes` and `close --yes`. */
const VERBS = ["agents", "ls", "tail", "send", "questions", "answer", "reviews", "review", "needs", "project", "file", "launch"];

/** A folder of its own: no project's settings or CLAUDE.md apply, and Claude asks to trust it only once. */
const CAPTAIN_DIR = join(STATE_DIR, "captain");

/**
 * Refuses every command outside the allow list instead of prompting. Not `--permission-mode dontAsk`: that refuses
 * AskUserQuestion too, even when it's allowed. If this hook fails, Claude prompts.
 */
const REFUSE = JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "The captain can't run this command." } } });
const refuseCommands = { matcher: "Bash", hooks: [{ type: "command", command: `cat >/dev/null; printf %s ${shellQuote(REFUSE)}` }] };

/**
 * Always Claude Code, whatever `agentCommand` says, limited to the allow list and AskUserQuestion. User settings and MCP
 * servers stay out, since either can widen it (an `alto:*` rule, Linear's merge tool).
 */
async function captainCommand(config: Config): Promise<string> {
  const allowed = VERBS.map((v) => shellQuote(`Bash(alto ${v}:*)`)).join(" ");
  return [
    shellQuote(claudeBin(config)),
    shellQuote("What needs me?"),
    `--append-system-prompt ${promptArg("captain", prompt("captain", { filing: await filingRules(config) }))}`,
    "--tools Bash,AskUserQuestion",
    `--allowedTools ${allowed}`,
    settingsFlag("captain", { hooks: { PermissionRequest: [refuseCommands, questionHook(" --captain")] } }),
    "--permission-mode default --strict-mcp-config --setting-sources project",
  ].join(" ");
}

/** How I file issues: the same style rules and guideline files quick capture gets. */
const filingRules = async (config: Config) => [workflowStyle(config.linearStyle), await guidelinesText(config)].filter(Boolean).join("\n\n") || "None set.";

/** The captain's pane, if there is one. `running` is false when its Claude has exited to the shell. */
export function captainPane(tree: rex.RexSession[]) {
  const pane = tree
    .flatMap((s) => s.windows.flatMap((window) => window.blocks.map((block) => ({ sessionId: s.sessionId, window, block }))))
    .find((p) => p.block.label === CAPTAIN);
  return pane && { ...pane, running: isClaude(pane.block) || !isShell(pane.block) };
}

/** Focuses the captain, or starts it in its own Rex session; a captain pane whose Claude has exited is reused. */
export async function openCaptain(config: Config, focus = true): Promise<{ action: "focused" | "running" | "started"; sessionId: string; windowId: string; blockId: string; warning?: string }> {
  const open = captainPane(await rex.snapshot());
  if (open?.running) {
    const { sessionId, window: { windowId }, block: { blockId } } = open;
    if (focus) await rex.jumpTo(sessionId, windowId, blockId);
    return { action: focus ? "focused" : "running", sessionId, windowId, blockId };
  }

  mkdirSync(CAPTAIN_DIR, { recursive: true });
  let target: { sessionId: string; windowId: string; blockId: string };
  if (open) target = { sessionId: open.sessionId, windowId: open.window.windowId, blockId: open.block.blockId };
  else {
    const { sessionId, created } = await rex.ensureSession(CAPTAIN, CAPTAIN_DIR);
    target = { sessionId, ...(created ? await rex.firstPane(sessionId) : await rex.newTab(sessionId, CAPTAIN, CAPTAIN_DIR, focus)) };
    if (created) await rex.renameWindow(sessionId, target.windowId, CAPTAIN).catch(() => {});
    // Not best-effort: without the label the next open would start a second captain.
    await rex.renameBlock(sessionId, target.blockId, CAPTAIN);
  }
  const home = otherHome ? `export HOME=${shellQuote(otherHome)} && ` : "";
  // The allow list matches the word `alto`, so put this checkout's on PATH when none is installed.
  const path = findBin("alto") ? "" : `export PATH=${shellQuote(dirname(fileURLToPath(new URL("../bin/alto", import.meta.url))))}:"$PATH" && `;
  await rex.runInBlock(target.sessionId, target.blockId, `${home}${path}export ALTO_CAPTAIN=1 && cd ${shellQuote(CAPTAIN_DIR)} && ${await captainCommand(config)}`);
  let warning: string | undefined;
  if (focus) await rex.jumpTo(target.sessionId, target.windowId, target.blockId).catch((e: Error) => (warning = e.message));
  return { action: "started", ...target, warning };
}
