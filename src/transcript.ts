import { join } from "node:path";
import { claudeProjectDir, claudeSessionFor } from "./launch.ts";
import type { Launch } from "./state.ts";

/** Reads agents' Claude Code transcripts. */

export type Turn = { role: "user" | "assistant" | "tool"; at: string; text: string };
type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> };
type Rec = { type?: string; isSidechain?: boolean; isMeta?: boolean; timestamp?: string; message?: { content?: string | Block[] } };

/** A tool call in one line: its name and the input that says what it did. */
function toolLine(b: Block): string {
  const i = b.input ?? {};
  const what = [i.description, i.command, i.file_path, i.pattern, i.url, i.prompt].find((v) => typeof v === "string") as string | undefined;
  const one = what?.replace(/\s+/g, " ").trim();
  return one ? `${b.name}: ${one.length > 120 ? `${one.slice(0, 119)}…` : one}` : (b.name ?? "tool");
}

/** Prompts, replies and tool calls from a Claude transcript, oldest first. Skips tool results, thinking, subagents and meta records. */
export function transcriptTurns(jsonl: string): Turn[] {
  const out: Turn[] = [];
  for (const line of jsonl.split("\n")) {
    let r: Rec;
    try {
      r = JSON.parse(line) as Rec;
    } catch {
      continue;
    }
    if ((r.type !== "user" && r.type !== "assistant") || r.isSidechain || r.isMeta) continue;
    const at = r.timestamp ?? "";
    const content = r.message?.content;
    if (typeof content === "string") {
      if (r.type === "user" && content.trim()) out.push({ role: "user", at, text: content.trim() });
      continue;
    }
    for (const b of content ?? []) {
      if (b.type === "text" && b.text?.trim()) out.push({ role: r.type, at, text: b.text.trim() });
      else if (b.type === "tool_use") out.push({ role: "tool", at, text: toolLine(b) });
    }
  }
  return out;
}

/** The launch's Claude session and its transcript file, which may not exist yet. */
export function transcriptOf(l: Launch): { session: string; file: string } | undefined {
  const session = claudeSessionFor(l);
  return session ? { session, file: join(claudeProjectDir(l.worktree), `${session}.jsonl`) } : undefined;
}
