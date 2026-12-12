import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { execa } from "execa";
import { claudeBin, type Config, expandHome, STATE_DIR } from "./config.ts";
import type { PR } from "./github.ts";
import { prompt } from "./prompts.ts";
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
const prBroken = (p: PR) => p.conflicts || p.checks === "FAILURE" || p.checks === "ERROR" || p.review === "CHANGES_REQUESTED";
const prReady = (p: PR) => !p.isDraft && !prBroken(p) && (p.checks === "SUCCESS" || p.checks === null);
const ref = (i: Issue) => `"${i.title}" (${i.identifier})`;

/**
 * One rollup per project, not a list of every PR and sub-issue: the brief is a 30k-foot view.
 * Ages ("untouched 15d") are what let the writer spot stalls.
 */
export function briefFacts(issues: Issue[], today: TodayData, agents: Map<string, AgentInfo>, projectOf: (i: Issue) => string, config: Config, extra: Map<string, string[]> = new Map()): string {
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
    const needs = [...stuck.map((i) => `${ref(i)} agent ${agent(i)!.state}${agent(i)!.msg ? `: ${agent(i)!.msg}` : ""}`), ...open.filter(prBroken).map((p) => `${prRef(p)}${p.conflicts ? " has merge conflicts" : ""}`)];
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
    lines.push(...(extra.get(name) ?? []));
  }
  return lines.join("\n");
}

/** Writes today's brief with Claude Code in print mode and caches it for the day. */
export async function writeBrief(facts: string, config: Config): Promise<Brief> {
  const { stdout } = await execa(claudeBin(config), ["-p", prompt("brief", { facts }), "--model", config.briefModel, "--output-format", "json"], {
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
