import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { execa } from "execa";
import { type Config, expandHome, STATE_DIR } from "./config.ts";
import type { PR } from "./github.ts";
import type { Issue } from "./linear.ts";
import type { AgentInfo } from "./ui/theme.tsx";
import type { TodayData } from "./ui/TodayView.tsx";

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

const daysAgo = (iso: string | number) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
const isOpen = (i: Issue) => i.state.type !== "completed" && i.state.type !== "canceled";
const prBroken = (p: PR) => p.checks === "FAILURE" || p.checks === "ERROR" || p.review === "CHANGES_REQUESTED";
const prReady = (p: PR) => !p.isDraft && !prBroken(p) && (p.checks === "SUCCESS" || p.checks === null);
const ref = (i: Issue) => `"${i.title}" (${i.identifier})`;

/**
 * One rollup per project, not a list of every PR and sub-issue: the brief is a 30k-foot view.
 * Ages ("untouched 15d") are what let the writer spot stalls.
 */
export function briefFacts(issues: Issue[], today: TodayData, agents: Map<string, AgentInfo>, projectOf: (i: Issue) => string, config: Config, seo: Map<string, string[]> = new Map()): string {
  const everything = [...issues.flatMap((i) => [i, ...i.children]), ...today.done];
  const byId = new Map(everything.map((i) => [i.identifier, i]));
  const prProject = (p: PR) => {
    const i = p.issue && byId.get(p.issue);
    if (i) return projectOf(i);
    const repo = p.repo.split("/")[1]!;
    return config.projects.find((c) => basename(expandHome(c.repo)) === repo)?.session ?? repo;
  };
  const prRef = (p: PR) => `"${p.title}" (${p.repo.split("/")[1]}#${p.number})`;
  const agent = (i: Issue) => agents.get(i.identifier)?.block?.status;

  const order = config.projects.map((p) => p.session);
  const names = [...new Set([...issues.map(projectOf), ...today.done.map(projectOf), ...today.open.map(prProject), ...today.merged.map(prProject)])].sort(
    (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99),
  );

  const lines: string[] = [`Date: ${new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}`];
  for (const name of names) {
    const mine = issues.filter((i) => projectOf(i) === name);
    const done = today.done.filter((i) => projectOf(i) === name);
    const open = today.open.filter((p) => prProject(p) === name);
    const merged = today.merged.filter((p) => prProject(p) === name && !(p.issue && done.some((d) => d.identifier === p.issue)));
    const active = mine.filter((i) => i.state.type !== "backlog");
    const touched = [...active.flatMap((i) => [i, ...i.children]), ...done].map((i) => daysAgo(i.updatedAt));
    if (!active.length && !done.length && !open.length && !merged.length) continue;

    // A parent's own updatedAt goes stale while its sub-issues move.
    const untouched = (i: Issue) => Math.min(...[i, ...i.children].map((x) => daysAgo(x.updatedAt)));
    const describe = (i: Issue) => {
      const a = agent(i);
      const bits = [
        i.subIssues.total ? `${i.subIssues.done}/${i.subIssues.total} sub-issues done` : "",
        `untouched ${untouched(i)}d`,
        a ? `agent ${a.state}` : "",
      ].filter(Boolean);
      return `${ref(i)} [${bits.join(", ")}]`;
    };
    const stuck = [...mine.flatMap((i) => [i, ...i.children])].filter((i) => ["blocked", "error"].includes(agent(i)?.state ?? ""));
    const needs = [...stuck.map((i) => `${ref(i)} agent ${agent(i)!.state}${agent(i)!.msg ? `: ${agent(i)!.msg}` : ""}`), ...open.filter(prBroken).map(prRef)];
    const ready = open.filter(prReady);
    const inProgress = active.filter((i) => i.state.type === "started");
    const todo = active.filter((i) => i.state.type === "unstarted");

    lines.push("", `## ${name}`, `- Last movement: ${touched.length ? `${Math.min(...touched)}d ago` : "none"}`);
    if (needs.length) lines.push(`- Needs you: ${needs.join("; ")}`);
    if (ready.length) lines.push(`- Ready to merge: ${ready.map(prRef).join("; ")}`);
    if (inProgress.length) lines.push(`- In progress: ${inProgress.map(describe).join("; ")}`);
    if (todo.length) lines.push(`- Todo: ${todo.map(describe).join("; ")}`);
    if (done.length || merged.length) lines.push(`- Done since yesterday: ${[...done.map(ref), ...merged.map(prRef)].join("; ")}`);
    const backlog = mine.length - active.length;
    if (backlog) lines.push(`- Backlog: ${backlog}`);
    lines.push(...(seo.get(name) ?? []));
  }
  return lines.join("\n");
}

const PROMPT = (facts: string) => `You write my private morning brief about my side projects. Below are today's facts from Linear, GitHub and my coding agents. Write the brief from these facts only.

Voice: a blend of four influences, used as lenses, not impressions:
- Ben Thompson: find the one strategic thread connecting the projects and say why it matters.
- Cal Newport: protect depth. Name the single most important deep-work block for today and what to leave alone.
- David Allen: every open loop gets a concrete, verb-first next physical action; note what's waiting on someone or something.
- Matt Levine: dry wit. One wry observation, earned by the facts, as a closing aside.

This is the 30,000-foot view, not a status report. Think in projects and launches, not tickets.

Format (Markdown, under 250 words):
# <a headline, 4-8 words, specific to today>
<one-sentence dek>

## The one thing
<2-3 sentences: the deep-work block, why it, rough time box>

## Projects
- <Project>: <one or two sentences on where it stands against its launch or goal>
<one bullet per project that has launch-blocking work, a stall, or real news; skip the rest>

## Next actions
- <verb-first action naming the work in plain words> (<ISSUE-ID>)
<2-4 bullets, most important first>

## Aside
<1-2 sentences>

What to include:
- Launch-blocking work only: open items on a project's path to launch or its next release (release builds, signing, payments, store, legal or business setup), or something broken for users. Leave out polish, internal tooling, refactors, and individual PRs and sub-issues unless one of them blocks a launch or needs me.
- Umbrella work as progress, not parts: "dedup is 5 of 7 done", not a list of its sub-issues.
- Stalls: when a project's launch-blocking work has gone 7+ days untouched, say so plainly and name the first small step that gets it moving.
- Growth: when a project has search traffic numbers, weave them into its line next to its engineering progress. If recent traffic is up, congratulate me with the numbers. If it's down, say so straight. Don't claim what caused a change.
- PRs ready to merge or agents waiting on me: one Next action at most, grouped ("merge the two ready Alto PRs").

Rules:
- Name work by what it is, in plain words from its title ("the Harbor release build"). IDs are a reference for me to click, not a name: put them in parentheses after the description. Never start a sentence or bullet with an ID, and never use an ID as the subject.
- Never invent facts, numbers, people, causes, or dependencies between issues not in the data.
- No em dashes. Plain words. Don't use tools. Output only the brief.

Facts:
${facts}`;

/** Writes today's brief with Claude Code in print mode and caches it for the day. */
export async function writeBrief(facts: string, config: Config): Promise<Brief> {
  const { stdout } = await execa("claude", ["-p", PROMPT(facts), "--model", config.briefModel, "--output-format", "json"], {
    cwd: homedir(),
    stdin: "ignore",
    timeout: 180_000,
  });
  const text = String((JSON.parse(stdout) as { result?: string }).result ?? "").trim();
  if (!text.startsWith("#")) throw new Error(`Brief came back malformed: ${text.split("\n")[0]?.slice(0, 100)}`);
  const writtenAt = new Date();
  mkdirSync(DIR, { recursive: true });
  writeFileSync(file(localDate()), `${text}\n\n<!-- written ${writtenAt.getTime()} -->\n`);
  return { text, writtenAt };
}
