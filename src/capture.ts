import { homedir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";

export type CaptureResult = { id: string; title: string; url?: string; duplicate: boolean };

const PROMPT = (text: string, project: string | null) => `Create a Linear issue from this quick note, following my Linear guideline (title style, duplicate check, team/project from the repo table, assignee me, Todo).

Note: ${text}
${project ? `Context: I was looking at the "${project}" project when I wrote it.` : "Context: no project selected; infer the team/project from the note, defaulting to the current repo's."}

Don't ask questions; make your best guess. Reply with exactly one line and nothing else:
CREATED <ID> <title> <url>
or, if an open issue already covers it:
DUPLICATE <ID> <title> <url>`;

/**
 * Hands a rough note to Claude Code in print mode, so issue creation follows the same
 * guidelines and Linear MCP as interactive sessions. Only Linear tools are allowed.
 */
export async function captureIssue(text: string, config: Config, projectSession: string | null): Promise<CaptureResult> {
  // Run from the project's repo so "pick team from current repo" resolves correctly.
  const repo = config.projects.find((p) => p.session === projectSession)?.repo;
  const cwd = repo ? expandHome(repo) : join(homedir(), "Projects");
  const { stdout } = await execa(
    "claude",
    ["-p", PROMPT(text, projectSession), "--model", config.captureModel, "--allowedTools", "mcp__plugin_linear_linear", "--output-format", "json"],
    { cwd, timeout: 120_000 },
  );
  const reply = String((JSON.parse(stdout) as { result?: string }).result ?? "").trim();
  const m = reply.match(/^(CREATED|DUPLICATE)\s+([A-Z]+-\d+)\s+(.*?)(?:\s+(https:\/\/linear\.app\/\S+))?$/m);
  if (!m) throw new Error(`Couldn't create issue: ${reply.split("\n")[0]?.slice(0, 120) || "no reply"}`);
  return { duplicate: m[1] === "DUPLICATE", id: m[2]!, title: m[3]!, url: m[4] };
}
