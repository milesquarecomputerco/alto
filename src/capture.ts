import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";
import { createIssue, type IssueDraft, searchOpenIssues } from "./linear.ts";

export type CaptureResult = { id: string; title: string; url?: string; duplicate: boolean };

type Reply = { duplicate: string } | IssueDraft;

const PROMPT = (text: string, guidelines: string, config: Config, project: string | null, candidates: string) => `Turn my quick note into one Linear issue, following my guidelines below.

<guidelines>
${guidelines}
</guidelines>

Projects (team / Linear project → name I use):
${config.projects.map((p) => `- ${p.team}${p.project ? ` / ${p.project}` : ""} → ${p.session}`).join("\n")}

${project ? `I was looking at "${project}" when I wrote the note; use it unless the note is clearly about something else.` : "No project selected; infer team/project from the note."}

Open issues that might already cover it:
${candidates || "(none found)"}

Note: ${text}

Don't ask questions; make your best guess. Reply with JSON only, no prose or code fences. One of:
{"duplicate": "<ID of an open issue above that already covers the note>"}
{"team": "<team key>", "project": "<Linear project name or null>", "title": "…", "description": "…", "label": "Bug" | "Feature" | "Improvement" | null, "backlog": <true only if I said someday/later>}`;

/** One model call with no tools; alto does the Linear search and create itself. */
async function draft(prompt: string, model: string): Promise<Reply> {
  const { stdout } = await execa(
    "claude",
    // No tools, MCP servers, skills or user settings (plugins, output styles): a single fast turn.
    ["-p", prompt, "--model", model, "--output-format", "json", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "project"],
    // A neutral cwd so no project settings load; stdin closed or claude waits 3s for piped input.
    { cwd: tmpdir(), stdin: "ignore", timeout: 60_000 },
  );
  const reply = String((JSON.parse(stdout) as { result?: string }).result ?? "");
  const json = reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1);
  try {
    return JSON.parse(json) as Reply;
  } catch {
    throw new Error(`Couldn't create issue: ${reply.trim().split("\n")[0]?.slice(0, 120) || "no reply"}`);
  }
}

export async function captureIssue(text: string, config: Config, projectSession: string | null): Promise<CaptureResult> {
  const [guidelines, candidates] = await Promise.all([
    Promise.all(config.guidelines.map((f) => readFile(expandHome(f), "utf8").catch(() => ""))).then((g) => g.filter(Boolean).join("\n\n")),
    searchOpenIssues(text).catch(() => []),
  ]);
  const list = candidates.map((c) => `- ${c.identifier} ${c.title} (${c.team}${c.project ? ` / ${c.project}` : ""})`).join("\n");
  const reply = await draft(PROMPT(text, guidelines, config, projectSession, list), config.captureModel);

  if ("duplicate" in reply) {
    const dupe = candidates.find((c) => c.identifier === reply.duplicate);
    if (dupe) return { duplicate: true, id: dupe.identifier, title: dupe.title, url: dupe.url };
    throw new Error(`Couldn't create issue: model named unknown duplicate ${reply.duplicate}`);
  }
  if (!reply.title || !reply.team) throw new Error("Couldn't create issue: reply had no title or team");
  const issue = await createIssue(reply);
  return { duplicate: false, ...issue };
}
