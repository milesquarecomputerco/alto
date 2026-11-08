import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { type Config, STATE_DIR } from "./config.ts";
import type { Issue } from "./linear.ts";
import type { AgentInfo } from "./ui/theme.tsx";
import type { TodayRow } from "./ui/TodayView.tsx";

const DIR = join(STATE_DIR, "briefs");
const localDate = (d = new Date()) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD, local
const file = (date: string) => join(DIR, `${date}.md`);

export type Brief = { text: string; writtenAt: Date };

export function loadBrief(date = localDate()): Brief | null {
  const f = file(date);
  if (!existsSync(f)) return null;
  const text = readFileSync(f, "utf8");
  return { text, writtenAt: new Date(Number(text.match(/<!-- written (\d+) -->/)?.[1] ?? 0)) };
}

const daysAgo = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

/** The Today list, flattened into plain facts with the detail a writer needs (age, progress, agent activity). */
export function briefFacts(rows: TodayRow[], allIssues: Issue[], agents: Map<string, AgentInfo>, projectOf: (i: Issue) => string): string {
  const lines: string[] = [`Date: ${new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}`];
  for (const row of rows) {
    if (row.kind === "group") {
      lines.push("", `## ${row.name}`);
      continue;
    }
    if (row.kind === "pr") {
      const p = row.pr;
      lines.push(`- PR "${p.title}" (${p.repo.split("/")[1]}#${p.number}) · ${row.note.text}${p.issue ? ` · issue ${p.issue}` : ""}`);
      continue;
    }
    const i = row.issue;
    const a = agents.get(i.identifier)?.block?.status;
    const bits = [
      projectOf(i),
      i.state.name,
      `updated ${daysAgo(i.updatedAt)}d ago`,
      i.subIssues.total ? `${i.subIssues.done}/${i.subIssues.total} sub-issues done` : "",
      i.prs ? `${i.prs} PR(s)` : "",
      i.labels.length ? i.labels.join(", ") : "",
      a ? `agent ${a.state}${a.msg ? `: ${a.msg}` : ""}` : "",
    ].filter(Boolean);
    lines.push(`- "${i.title}" (${i.identifier}) · ${bits.join(" · ")}`);
    const open = i.children.filter((c) => c.state.type !== "completed" && c.state.type !== "canceled").map((c) => `${c.title} (${c.identifier})`);
    if (open.length) lines.push(`  open sub-issues: ${open.join("; ")}`);
  }
  const backlog = allIssues.filter((i) => i.state.type === "backlog");
  const todo = allIssues.filter((i) => i.state.type === "unstarted");
  lines.push("", `## Counts`, `- Todo: ${todo.length} · Backlog: ${backlog.length}`);
  return lines.join("\n");
}

const PROMPT = (facts: string) => `You write my private morning brief about my side projects. Below are today's facts from Linear, GitHub and my coding agents. Write the brief from these facts only.

Voice: a blend of four influences, used as lenses, not impressions:
- Ben Thompson: find the one strategic thread connecting the projects and say why it matters.
- Cal Newport: protect depth. Name the single most important deep-work block for today and what to leave alone.
- David Allen: every open loop gets a concrete, verb-first next physical action; note what's waiting on someone or something.
- Matt Levine: dry wit. One wry observation, earned by the facts, as a closing aside.

Format (Markdown, under 350 words):
# <a headline, 4-8 words, specific to today>
<one-sentence dek>

## The one thing
<2-3 sentences: the deep-work block, why it, rough time box>

## What's going on
<one short paragraph connecting threads across projects>

## Next actions
- <verb-first action naming the work in plain words> (<ISSUE-ID or repo#PR>)
<3-6 bullets, most important first; include merges and agent follow-ups>

## Open loops
- <stalled, waiting, or drifting item and a do / defer / drop call>
<1-4 bullets; omit the section if nothing qualifies>

## Aside
<1-2 sentences>

Rules:
- Name work by what it is, in plain words from its title ("verify the Alto launch flow", "the Harbor build fix"). IDs are a reference for me to click, not a name: put them in parentheses after the description, e.g. "verify the Alto launch flow (SIDE-2)". Never start a sentence or bullet with an ID, and never use an ID as the subject.
- Never invent facts, numbers, people, causes, or dependencies between issues not in the data.
- Next actions and Open loops must agree with each other.
- No em dashes. Plain words. Don't use tools. Output only the brief.

Facts:
${facts}`;

/** Writes today's brief with Claude Code in print mode and caches it for the day. */
export async function writeBrief(facts: string, config: Config): Promise<Brief> {
  const { stdout } = await execa("claude", ["-p", PROMPT(facts), "--model", config.briefModel, "--output-format", "json"], {
    cwd: homedir(),
    timeout: 180_000,
  });
  const text = String((JSON.parse(stdout) as { result?: string }).result ?? "").trim();
  if (!text.startsWith("#")) throw new Error(`Brief came back malformed: ${text.split("\n")[0]?.slice(0, 100)}`);
  const writtenAt = new Date();
  mkdirSync(DIR, { recursive: true });
  writeFileSync(file(localDate()), `${text}\n\n<!-- written ${writtenAt.getTime()} -->\n`);
  return { text, writtenAt };
}
