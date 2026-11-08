import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";
import { createIssue, type IssueDraft, searchOpenIssues } from "./linear.ts";

export type CaptureResult = { id: string; title: string; url?: string; duplicate: boolean };

/** `parent` is the index of an earlier item in the same reply. */
type Item = { duplicate: string } | (Omit<IssueDraft, "parentId"> & { parent?: number | null });

const PROMPT = (text: string, guidelines: string, config: Config, project: string | null, candidates: string) => `Turn my quick note into Linear issues, following my guidelines below. Usually that's one issue; if the note asks for several, create each one.

<guidelines>
${guidelines}
</guidelines>

Projects (team / Linear project → name I use):
${config.projects.map((p) => `- ${p.team}${p.project ? ` / ${p.project}` : ""} → ${p.session}`).join("\n")}

${project ? `I was looking at "${project}" when I wrote the note; use it unless the note is clearly about something else.` : "No project selected; infer team/project from the note."}

Open issues that might already cover it:
${candidates || "(none found)"}

Note: ${text}

Don't ask questions; make your best guess. Reply with a JSON array only, no prose or code fences, one element per issue. Each element is one of:
{"duplicate": "<ID of an open issue above that already covers that item>"}
{"team": "<team key>", "project": "<Linear project name or null>", "title": "…", "description": "…", "label": "Bug" | "Feature" | "Improvement" | null, "backlog": <true only if I said someday/later>, "parent": <index of an earlier element in this array if this is its sub-issue, else null>}`;

/** One model call with no tools; alto does the Linear search and create itself. */
async function draft(prompt: string, model: string): Promise<Item[]> {
  const { stdout } = await execa(
    "claude",
    // No tools, MCP servers, skills or user settings (plugins, output styles): a single fast turn.
    ["-p", prompt, "--model", model, "--output-format", "json", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "project"],
    // A neutral cwd so no project settings load; stdin closed or claude waits 3s for piped input.
    { cwd: tmpdir(), stdin: "ignore", timeout: 60_000 },
  );
  const reply = String((JSON.parse(stdout) as { result?: string }).result ?? "");
  // An array, or a bare object if the model ignores the array format.
  const start = reply.search(/[[{]/);
  const json = reply.slice(start, Math.max(reply.lastIndexOf("]"), reply.lastIndexOf("}")) + 1);
  try {
    const parsed = JSON.parse(json) as Item | Item[];
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    throw new Error(`Couldn't create issue: ${reply.trim().split("\n")[0]?.slice(0, 120) || "no reply"}`);
  }
}

export async function captureIssues(text: string, config: Config, projectSession: string | null): Promise<CaptureResult[]> {
  const [guidelines, candidates] = await Promise.all([
    Promise.all(config.guidelines.map((f) => readFile(expandHome(f), "utf8").catch(() => ""))).then((g) => g.filter(Boolean).join("\n\n")),
    searchOpenIssues(text).catch(() => []),
  ]);
  const list = candidates.map((c) => `- ${c.identifier} ${c.title} (${c.team}${c.project ? ` / ${c.project}` : ""})`).join("\n");
  const items = await draft(PROMPT(text, guidelines, config, projectSession, list), config.captureModel);
  if (!items.length) throw new Error("Couldn't create issue: empty reply");
  // Validate everything first so a bad item doesn't leave earlier ones half-filed.
  for (const item of items) {
    if ("duplicate" in item) {
      if (!candidates.some((c) => c.identifier === item.duplicate)) throw new Error(`Couldn't create issue: model named unknown duplicate ${item.duplicate}`);
    } else if (!item.title || !item.team) throw new Error("Couldn't create issue: reply had no title or team");
  }

  // In order, so a parent exists before its sub-issues. Linear UUIDs of created items, by index.
  const uuids: (string | undefined)[] = [];
  const results: CaptureResult[] = [];
  for (const item of items) {
    if ("duplicate" in item) {
      const dupe = candidates.find((c) => c.identifier === item.duplicate)!;
      uuids.push(undefined);
      results.push({ duplicate: true, id: dupe.identifier, title: dupe.title, url: dupe.url });
      continue;
    }
    const { parent, ...d } = item;
    const parentId = parent != null && parent < uuids.length ? uuids[parent] : undefined;
    const issue = await createIssue({ ...d, parentId });
    uuids.push(issue.uuid);
    results.push({ duplicate: false, id: issue.id, title: issue.title, url: issue.url });
  }
  return results;
}
