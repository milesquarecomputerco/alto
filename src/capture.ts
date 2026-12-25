import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execa, execaSync } from "execa";
import { AGENTS, claudeBin, type Config, expandHome, type FeedbackConfig, STATE_DIR } from "./config.ts";
import { createIssue, type IssueDraft, issueUuid, searchOpenIssues, uploadFile } from "./linear.ts";
import { prompt, workflow } from "./prompts.ts";

/** `sub`: filed as a sub-issue (of another item in the same capture, or of an existing issue). */
export type CaptureResult = { id: string; title: string; url?: string; duplicate: boolean; sub?: boolean };

/** `parent` is the index of an earlier item in the same reply, or an existing issue's ID ("SIDE-12"). */
type Item = { duplicate: string } | (Omit<IssueDraft, "parentId"> & { parent?: number | string | null });

const PROMPT = (note: string, guidelines: string, config: Config, project: string | null, candidates: string) =>
  prompt("capture", {
    note,
    workflow: workflow(config.linearStyle),
    // Optional extras from config, after the workflow.
    guidelines: guidelines && `\n<guidelines>\n${guidelines}\n</guidelines>\n`,
    candidates: candidates || "(none found)",
    // A team entry takes issues with no project (SIDE-381), so the model can file there without inventing one.
    projects: config.projects.map((p) => `- ${p.team}${p.project ? ` / ${p.project}` : " (whole team; project may be null)"} → ${p.session}`).join("\n"),
    focus: project
      ? `I was looking at "${project}" when I wrote the note; use it unless the note is clearly about something else.`
      : "No project selected; infer team/project from the note.",
  });

const FAILURES = join(STATE_DIR, "logs", "capture");

/** Saves a failed capture's prompt and raw reply, since the error shown is one trimmed line. Best effort. */
function logFailure(error: string, prompt: string, reply: string) {
  try {
    mkdirSync(FAILURES, { recursive: true });
    const file = join(FAILURES, `${new Date().toISOString().replace(/[:.]/g, "-")}.md`);
    writeFileSync(file, `# ${error}\n\n## Prompt\n\n${prompt}\n\n## Reply\n\n${reply || "(empty)"}\n`);
  } catch {}
}

/** One model call with no tools, returning the parsed items and the raw reply. Failures are logged. */
async function ask<T>(prompt: string, config: Config): Promise<{ items: T[]; reply: string }> {
  let reply: string;
  try {
    const { stdout } = await execa(
      claudeBin(config),
      // No tools, MCP servers, skills or user settings (plugins, output styles): a single fast turn.
      ["-p", prompt, "--model", config.captureModel, "--output-format", "json", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", "project"],
      // A neutral cwd so no project settings load; stdin closed or claude waits 3s for piped input.
      { cwd: tmpdir(), stdin: "ignore", timeout: 60_000 },
    );
    reply = String((JSON.parse(stdout) as { result?: string }).result ?? "");
  } catch (e) {
    const err = e as Error & { stdout?: string; stderr?: string; exitCode?: number; timedOut?: boolean };
    // execa's message repeats the whole command line, prompt included.
    const why = err.timedOut ? "claude timed out" : err.exitCode != null ? `claude exited ${err.exitCode}` : err.message;
    logFailure(why, prompt, [err.stdout, err.stderr].filter(Boolean).join("\n\n"));
    throw e;
  }
  // An array, or a bare object if the model ignores the array format.
  const start = reply.search(/[[{]/);
  const json = reply.slice(start, Math.max(reply.lastIndexOf("]"), reply.lastIndexOf("}")) + 1);
  try {
    const parsed = JSON.parse(json) as T | T[];
    return { items: Array.isArray(parsed) ? parsed : [parsed], reply };
  } catch {
    const error = `Couldn't create issue: ${reply.trim().split("\n")[0]?.slice(0, 120) || "no reply"}`;
    logFailure(error, prompt, reply);
    throw new Error(error);
  }
}

/** One model call with no tools; alto does the Linear search and create itself. Feedback (`feedback.ts`) uses it too. */
export const draft = async <T = Item>(prompt: string, config: Config): Promise<T[]> => (await ask<T>(prompt, config)).items;

export const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".heic": "image/heic", ".svg": "image/svg+xml",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".pdf": "application/pdf",
  ".txt": "text/plain", ".log": "text/plain", ".md": "text/markdown", ".json": "application/json", ".csv": "text/csv", ".zip": "application/zip",
};
const EXT = Object.keys(TYPES).map((e) => e.slice(1)).join("|");

/**
 * Local files dragged into the note. Terminals paste them as paths, escaped (`a\ b.png`), quoted, or raw with spaces,
 * so each path start is tried against each later `.ext` until one names a file that exists.
 */
export function findFiles(text: string): { start: number; end: number; path: string }[] {
  const found: { start: number; end: number; path: string }[] = [];
  const starts = /(?<=^|\s)['"]?(?:~\/|\/)/g;
  for (let m; (m = starts.exec(text)); ) {
    const ends = new RegExp(`\\.(?:${EXT})['"]?(?=\\s|$|[.,;:)])`, "gi");
    ends.lastIndex = m.index;
    for (let e; (e = ends.exec(text)); ) {
      const end = e.index + e[0].length;
      const raw = text.slice(m.index, end).replace(/^['"]|['"]$/g, "").replace(/\\(.)/g, "$1");
      const path = expandHome(raw);
      if (statSync(path, { throwIfNoEntry: false })?.isFile()) {
        found.push({ start: m.index, end, path });
        starts.lastIndex = end;
        break;
      }
    }
  }
  return found;
}

/** Uploads the note's files and swaps each path for a `[file N: name]` marker the model places in a description. */
async function withUploads(text: string, files: ReturnType<typeof findFiles>) {
  const links: string[] = [];
  // One at a time: Linear's signed upload URLs expire in 60s.
  for (const f of files) {
    const name = basename(f.path);
    const type = TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
    const url = await uploadFile(name, type, await readFile(f.path));
    links.push(`${type.startsWith("image/") ? "!" : ""}[${name}](${url})`);
  }
  let note = text;
  for (const [i, f] of [...files.entries()].reverse()) note = `${note.slice(0, f.start)}[file ${i + 1}: ${basename(f.path)}]${note.slice(f.end)}`;
  return { note, links };
}

/** Replaces `{{file N}}` with the uploaded file; any the model left out go at the end of the first issue. */
export function placeFiles(drafts: { description?: string }[], links: string[]) {
  const used = new Set<number>();
  for (const d of drafts) {
    d.description = d.description?.replace(/\{\{\s*file\s*(\d+)\s*\}\}/gi, (_, n: string) => {
      const link = links[Number(n) - 1];
      if (!link) return "";
      used.add(Number(n) - 1);
      return link;
    });
  }
  const rest = links.filter((_, i) => !used.has(i));
  if (rest.length && drafts[0]) drafts[0].description = [drafts[0].description, ...rest].filter(Boolean).join("\n\n");
}

let commit: string | undefined;
/** alto's own short commit, read once. */
function altoCommit() {
  try {
    commit ??= execaSync("git", ["-C", fileURLToPath(new URL("..", import.meta.url)), "rev-parse", "--short", "HEAD"]).stdout.trim();
  } catch {
    commit = "unknown";
  }
  return commit;
}

/** What a feedback note was written in: alto's commit, the tab, terminal size and agent. Shown in the modal and filed with the note. */
export function feedbackContext(config: Config, tab: string, columns: number, rows: number): [string, string][] {
  const agent = AGENTS.find((a) => a.command === config.agentCommand)?.label ?? config.agentCommand.split(" ")[0]!;
  return [
    ["alto", altoCommit()],
    ["Tab", tab],
    ["Terminal", `${columns}×${rows}`],
    ["Agent", agent],
  ];
}

/** `feedback`: file in this team/project whatever the model picks, with `context` in a collapsed section. */
export type CaptureOptions = { feedback?: FeedbackConfig; context?: [string, string][] };

/** `guidelines` files, less the one `linearStyle` already inlines into the workflow. */
const extraGuidelines = ({ guidelines, linearStyle: s }: Config) =>
  typeof s === "object" ? guidelines.filter((f) => expandHome(f) !== expandHome(s.file)) : guidelines;

/** Those files' text, joined; one that can't be read is skipped. */
export const guidelinesText = (config: Config): Promise<string> =>
  Promise.all(extraGuidelines(config).map((f) => readFile(expandHome(f), "utf8").catch(() => ""))).then((g) => g.filter(Boolean).join("\n\n"));

export async function captureIssues(text: string, config: Config, projectSession: string | null, opts: CaptureOptions = {}): Promise<CaptureResult[]> {
  const { feedback, context } = opts;
  const files = findFiles(text);
  // Paths make the duplicate search miss.
  const term = files.reduceRight((t, f) => t.slice(0, f.start) + t.slice(f.end), text);
  const [guidelines, candidates, { note, links }] = await Promise.all([
    guidelinesText(config),
    searchOpenIssues(term).catch(() => []),
    withUploads(text, files),
  ]);
  const list = candidates.map((c) => `- ${c.identifier} ${c.title} (${c.team}${c.project ? ` / ${c.project}` : ""})`).join("\n");
  const focus = feedback ? `${feedback.team}${feedback.project ? ` / ${feedback.project}` : ""}` : projectSession;
  const modelPrompt = PROMPT(note, guidelines, config, focus, list);
  const { items, reply } = await ask<Item>(modelPrompt, config);
  // A reply that parsed but can't be filed: log it like a parse failure.
  const fail = (error: string) => (logFailure(error, modelPrompt, reply), new Error(error));
  if (!items.length) throw fail("Couldn't create issue: empty reply");
  // Validate everything first so a bad item doesn't leave earlier ones half-filed.
  for (const item of items) {
    if ("duplicate" in item) {
      if (!candidates.some((c) => c.identifier === item.duplicate)) throw fail(`Couldn't create issue: model named unknown duplicate ${item.duplicate}`);
    } else if (!item.title || !item.team) throw fail("Couldn't create issue: reply had no title or team");
  }
  // Existing parents named by ID, resolved up front so an unknown one fails before anything is filed.
  const named = [...new Set(items.flatMap((i) => ("parent" in i && typeof i.parent === "string" ? [i.parent.toUpperCase()] : [])))];
  const existing = new Map(await Promise.all(named.map(async (id) => [id, await issueUuid(id)] as const)));
  const unknown = named.filter((id) => !existing.get(id));
  if (unknown.length) throw fail(`Couldn't create issue: no parent issue ${unknown.join(", ")}`);

  const drafts = items.filter((i): i is Exclude<Item, { duplicate: string }> => !("duplicate" in i));
  // Feedback goes where config says; the model can't file it elsewhere.
  if (feedback) {
    for (const d of drafts) {
      d.team = feedback.team;
      d.project = feedback.project ?? null;
    }
  }
  placeFiles(drafts, links);
  if (context?.length) {
    const section = `+++ Context\n\n${context.map(([k, v]) => `- ${k}: ${v}`).join("\n")}\n\n+++`;
    for (const d of drafts) d.description = [d.description, section].filter(Boolean).join("\n\n");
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
    const parentId =
      typeof parent === "string" ? existing.get(parent.toUpperCase()) : parent != null && parent < uuids.length ? uuids[parent] : undefined;
    const issue = await createIssue({ ...d, parentId });
    uuids.push(issue.uuid);
    results.push({ duplicate: false, id: issue.id, title: issue.title, url: issue.url, sub: !!parentId });
  }
  return results;
}
