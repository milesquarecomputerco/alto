import { homedir } from "node:os";
import { basename } from "node:path";
import type { RexBlock, RexWindow } from "./rex.ts";

const SHELLS = new Set(["zsh", "bash", "fish", "sh", "nu"]);
const DEV_SERVER = /^(npm|pnpm|yarn|bun)( run)? (dev|start|serve|preview)\b|\b(next|vite|astro|remix) dev\b/;

const folderName = (cwd: string) => (!cwd || cwd === homedir() ? "~" : basename(cwd));

/** The pane is running Claude Code (by foreground command, or by the app reporting status). */
export const isClaude = (b?: RexBlock) => b?.process?.command === "claude" || b?.status?.app === "claude-code";

/** The pane is at a shell prompt. */
export const isShell = (b: RexBlock) => !!b.process && (SHELLS.has(b.process.name) || b.process.command.startsWith("-"));

/**
 * A short, human name for a pane:
 * - Claude → its task title (Claude sets the terminal title per task)
 * - dev server → "server"
 * - idle shell → folder name (usually the repo)
 * - anything else → the command as typed
 */
export function blockName(b: RexBlock): string {
  if (b.label === "alto") return "alto";
  const p = b.process;
  if (isClaude(b)) return b.title || "claude";
  if (p && DEV_SERVER.test(p.command)) return "server";
  if (p && isShell(b)) return folderName(p.cwd);
  return p?.command || b.title || b.label;
}

/** The pane that represents a tab: the agent if there is one, otherwise the first pane. */
export const primaryBlock = (w: RexWindow) => w.blocks.find((b) => b.status) ?? w.blocks[0];

/** Custom tab labels win; Rex's default "Window <id>" falls back to the primary pane's name. */
export function windowName(w: RexWindow): string {
  if (!w.label.startsWith("Window ")) return w.label;
  const b = primaryBlock(w);
  return b ? blockName(b) : w.label;
}
