import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { claudeBin, type Config, expandHome, projectFor, STATE_DIR } from "./config.ts";
import { fetchPRActivity, repoProjects } from "./github.ts";
import { fetchIssueActivity, fetchIssuesById } from "./linear.ts";
import { prompt } from "./prompts.ts";
import { fmtDuration, fmtTokens, issueFinder } from "./stats.ts";
import { scanUsage, totalTokens } from "./usage.ts";

const DIR = join(STATE_DIR, "logs");
const DAYS = join(DIR, "days");
const HISTORY = join(homedir(), ".claude", "history.jsonl");

// ── Periods ────────────────────────────────────────────────────────────────

export type PeriodKind = "day" | "week" | "month";
/** [start, end) in local time. key names the files: 2026-11-07, 2026-W45, 2026-11. */
export type Period = { kind: PeriodKind; start: Date; end: Date; key: string; label: string };

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** The day, ISO week (Monday start) or month containing `anchor`. */
export function periodOf(kind: PeriodKind, anchor = new Date()): Period {
  const day = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  if (kind === "day") {
    return { kind, start: day, end: addDays(day, 1), key: dayKey(day), label: day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) };
  }
  if (kind === "week") {
    const start = addDays(day, -((day.getDay() + 6) % 7));
    const thursday = addDays(start, 3); // ISO: a week belongs to the year of its Thursday
    // Round to whole days first: a DST shift makes the span an hour short of a multiple of 7.
    const dayOfYear = Math.round((thursday.getTime() - new Date(thursday.getFullYear(), 0, 1).getTime()) / 86_400_000);
    const week = Math.floor(dayOfYear / 7) + 1;
    return { kind, start, end: addDays(start, 7), key: `${thursday.getFullYear()}-W${pad(week)}`, label: `Week of ${start.toLocaleDateString("en-US", { month: "short", day: "numeric" })}` };
  }
  const start = new Date(day.getFullYear(), day.getMonth(), 1);
  return { kind, start, end: new Date(day.getFullYear(), day.getMonth() + 1, 1), key: `${start.getFullYear()}-${pad(start.getMonth() + 1)}`, label: start.toLocaleDateString("en-US", { month: "long", year: "numeric" }) };
}

export const shiftPeriod = (p: Period, delta: number) =>
  periodOf(p.kind, p.kind === "month" ? new Date(p.start.getFullYear(), p.start.getMonth() + delta, 1) : addDays(p.start, delta * (p.kind === "week" ? 7 : 1)));

const daysIn = (p: Period) => {
  const out: Date[] = [];
  for (let d = p.start; d < p.end && d <= new Date(); d = addDays(d, 1)) out.push(d);
  return out;
};

// ── Facts ──────────────────────────────────────────────────────────────────

export type DayFacts = {
  date: string;
  /** Facts gathered after the day ended are final and never re-gathered. */
  gatheredAt: string;
  commits: { project: string; hash: string; subject: string; at: string }[];
  prs: { project: string; ref: string; title: string; event: "opened" | "merged"; issue?: string; at: string }[];
  issues: { project: string; id: string; title: string; event: "created" | "completed" | "canceled"; at: string }[];
  /** Interactive Claude Code sessions, by first prompt. */
  sessions: { project: string; id: string; prompts: number; first: string; at: string }[];
};

const dayFile = (date: string) => join(DAYS, `${date}.json`);

function loadDay(date: string): DayFacts | null {
  try {
    return JSON.parse(readFileSync(dayFile(date), "utf8")) as DayFacts;
  } catch {
    return null;
  }
}

const isFinal = (f: DayFacts | null) => !!f && new Date(f.gatheredAt) >= addDays(new Date(`${f.date}T00:00`), 1);

/** A fact with the issue it names, if any: gatherRange moves it to that issue's project. */
type Placed<T> = T & { issue?: string };

/**
 * My commits on any branch of each configured repo. Worktrees share their repo's objects, so one log per repo covers them.
 * A repo shared by several projects is read once, under the first; the issue ID in the subject says which it was for.
 */
async function gatherCommits(config: Config, start: Date, end: Date): Promise<Placed<DayFacts["commits"][number]>[]> {
  const issueIn = issueFinder(config);
  const seen = new Set<string>();
  const repos = new Set<string>();
  const out: Placed<DayFacts["commits"][number]>[] = [];
  for (const p of config.projects) {
    const repo = expandHome(p.repo);
    if (repos.has(repo) || !existsSync(repo)) continue;
    repos.add(repo);
    const email = (await execa("git", ["-C", repo, "config", "user.email"], { reject: false })).stdout.trim();
    if (!email) continue;
    const { stdout } = await execa(
      "git",
      ["-C", repo, "log", "--all", "--no-merges", `--author=${email}`, `--since=${start.toISOString()}`, `--until=${end.toISOString()}`, "--format=%h%x09%aI%x09%s"],
      { reject: false },
    );
    for (const line of stdout.split("\n").filter(Boolean)) {
      const [hash, at, subject] = line.split("\t") as [string, string, string];
      // Rebases and cherry-picks keep the author date: same date + subject on two branches is one commit.
      const id = `${p.session}\t${at}\t${subject}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ project: p.session, hash, subject, at, issue: issueIn({ text: subject }) });
    }
  }
  return out;
}

/** Repo path → session label; longest prefix wins, so worktrees under <repo>/.claude/worktrees map to their repo. */
function pathProject(config: Config) {
  const repos = config.projects.map((p) => ({ path: expandHome(p.repo), session: p.session })).sort((a, b) => b.path.length - a.path.length);
  return (path: string) => repos.find((r) => path === r.path || path.startsWith(`${r.path}/`))?.session ?? path.split("/").at(-1) ?? path;
}

/** Readable first prompt: alto's launch prompt shrinks to "Work on ENG-37", pasted-image tokens go. */
const promptText = (raw: string) =>
  raw
    .replace(/\[(Image|Pasted text) #\d+[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(Work on [A-Z]+-\d+)[.:].*$/, "$1");

function gatherSessions(config: Config, start: Date, end: Date): Placed<DayFacts["sessions"][number]>[] {
  if (!existsSync(HISTORY)) return [];
  const projectOf = pathProject(config);
  const issueIn = issueFinder(config);
  const [from, to] = [start.getTime(), end.getTime()];
  const byId = new Map<string, Placed<DayFacts["sessions"][number]>>();
  for (const line of readFileSync(HISTORY, "utf8").split("\n")) {
    if (!line) continue;
    let e: { display?: string; timestamp?: number; project?: string; sessionId?: string };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!e.timestamp || e.timestamp < from || e.timestamp >= to || !e.project) continue;
    const text = promptText(e.display ?? "");
    const id = e.sessionId ?? `${e.project}@${new Date(e.timestamp).toDateString()}`; // older entries have no session ID
    const s = byId.get(id);
    if (s) {
      s.prompts++;
      if (!s.first && text && !text.startsWith("/")) s.first = text.slice(0, 160);
    } else {
      byId.set(id, { project: projectOf(e.project), id, prompts: 1, first: text.startsWith("/") ? "" : text.slice(0, 160), at: new Date(e.timestamp).toISOString(), issue: issueIn({ path: e.project }) });
    }
  }
  return [...byId.values()];
}

/**
 * Gathers [start, end) in one pass per source (GitHub search allows ~30 calls a minute), then
 * splits it into local days. Each source fails on its own; a failed one leaves its part empty and the day non-final.
 */
async function gatherRange(config: Config, start: Date, end: Date, warn: (msg: string) => void): Promise<DayFacts[]> {
  const repoSession = await repoProjects(config).catch(() => new Map<string, string>());
  const [commits, prs, issues] = await Promise.allSettled([gatherCommits(config, start, end), fetchPRActivity(config, start, end), fetchIssueActivity(start, end)]);
  if (prs.status === "rejected") warn(`GitHub: ${(prs.reason as Error).message.split("\n")[0]}`);
  if (issues.status === "rejected") warn(`Linear: ${(issues.reason as Error).message}`);
  const failed = prs.status === "rejected" || issues.status === "rejected";

  const issueIn = issueFinder(config);
  const found = {
    commits: commits.status === "fulfilled" ? commits.value : [],
    prs: prs.status === "fulfilled" ? [...prs.value.opened, ...prs.value.merged] : [],
    events: issues.status === "fulfilled" ? issues.value : [],
    sessions: gatherSessions(config, start, end),
  };
  // Several projects can share a repo, so work goes to its issue's project when it names one, else to the repo's.
  const projectName = (i: { team: string; project: string | null }) => projectFor(config, i.team, i.project)?.session ?? i.project ?? i.team;
  const issueProject = new Map(found.events.map((i) => [i.identifier, projectName(i)]));
  const named = [...found.commits.map((c) => c.issue), ...found.sessions.map((s) => s.issue), ...found.prs.map((p) => issueIn({ text: p.issue }))];
  for (const i of await fetchIssuesById(named.filter((id): id is string => !!id && !issueProject.has(id)))) issueProject.set(i.identifier, projectName(i));
  const place = <T extends { project: string }>({ issue, ...fact }: Placed<T>) => ({ ...fact, project: (issue && issueProject.get(issue)) || fact.project });

  const all = {
    commits: found.commits.map(place),
    prs:
      prs.status === "fulfilled"
        ? [
            ...prs.value.opened.map((p) => ({ p, event: "opened" as const, at: p.createdAt })),
            ...prs.value.merged.map((p) => ({ p, event: "merged" as const, at: p.mergedAt! })),
          ].map(({ p, event, at }) => ({ project: (p.issue && issueProject.get(p.issue)) || (repoSession.get(p.repo) ?? p.repo), ref: `${p.repo.split("/")[1]}#${p.number}`, title: p.title, event, issue: p.issue, at }))
        : [],
    issues: found.events.map((i) => ({ project: projectName(i), id: i.identifier, title: i.title, event: i.event, at: i.at })),
    sessions: found.sessions.map(place),
  };
  // A failed source makes the facts incomplete: stamp them as gathered at the range start so they're retried.
  const gatheredAt = (failed ? start : new Date()).toISOString();
  const days: DayFacts[] = [];
  for (let d = start; d < end; d = addDays(d, 1)) {
    const key = dayKey(d);
    const on = <T extends { at: string }>(xs: T[]) => xs.filter((x) => dayKey(new Date(x.at)) === key).sort((a, b) => a.at.localeCompare(b.at));
    days.push({ date: key, gatheredAt, commits: on(all.commits), prs: on(all.prs), issues: on(all.issues), sessions: on(all.sessions) });
  }
  return days;
}

/** Day facts for the period: saved final days as-is, the rest gathered in one ranged pass and saved. */
export async function factsFor(config: Config, period: Period, warn: (msg: string) => void = () => {}): Promise<DayFacts[]> {
  const days = daysIn(period);
  const saved = new Map(days.map((d) => [dayKey(d), loadDay(dayKey(d))]));
  const missing = days.filter((d) => !isFinal(saved.get(dayKey(d))!));
  if (missing.length) {
    const fresh = await gatherRange(config, missing[0]!, addDays(missing.at(-1)!, 1), warn);
    mkdirSync(DAYS, { recursive: true });
    for (const f of fresh) {
      if (!missing.some((d) => dayKey(d) === f.date)) continue; // a final day inside the gathered span keeps its saved facts
      writeFileSync(dayFile(f.date), JSON.stringify(f, null, 2) + "\n");
      saved.set(f.date, f);
    }
  }
  return days.map((d) => saved.get(dayKey(d))!);
}

export type Counts = { commits: number; merged: number; done: number; sessions: number };

export const countFacts = (days: DayFacts[]): Counts => ({
  commits: days.reduce((n, d) => n + d.commits.length, 0),
  merged: days.reduce((n, d) => n + d.prs.filter((p) => p.event === "merged").length, 0),
  done: days.reduce((n, d) => n + d.issues.filter((i) => i.event === "completed").length, 0),
  sessions: days.reduce((n, d) => n + d.sessions.length, 0),
});

export const countsLine = (c: Counts) =>
  [`${c.commits} commits`, `${c.merged} PRs merged`, `${c.done} issues done`, `${c.sessions} Claude sessions`].join(" · ");

const isEmpty = (days: DayFacts[]) => days.every((d) => !d.commits.length && !d.prs.length && !d.issues.length && !d.sessions.length);

/** Plain-text facts grouped by project, so the writer sees each project's story in one place. Rollups prefix each line with its date. */
export function factsText(period: Period, days: DayFacts[]): string {
  const dated = period.kind !== "day";
  const when = (at: string) => (dated ? `${new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}: ` : "");
  const byProject = new Map<string, string[]>();
  const add = (project: string, line: string) => byProject.set(project, [...(byProject.get(project) ?? []), line]);
  for (const p of days.flatMap((d) => d.prs)) add(p.project, `- ${when(p.at)}PR ${p.event} "${p.title}" (${p.ref})${p.issue ? ` · issue ${p.issue}` : ""}`);
  for (const i of days.flatMap((d) => d.issues)) add(i.project, `- ${when(i.at)}issue ${i.event} "${i.title}" (${i.id})`);
  const commits = new Map<string, DayFacts["commits"]>();
  for (const c of days.flatMap((d) => d.commits)) commits.set(c.project, [...(commits.get(c.project) ?? []), c]);
  for (const [project, cs] of commits) {
    const cap = dated ? 40 : 30;
    add(project, `- ${cs.length} commit(s):`);
    for (const c of cs.slice(0, cap)) add(project, `  - ${when(c.at)}${c.subject}`);
    if (cs.length > cap) add(project, `  - …and ${cs.length - cap} more`);
  }
  const sessions = new Map<string, DayFacts["sessions"]>();
  for (const s of days.flatMap((d) => d.sessions)) sessions.set(s.project, [...(sessions.get(s.project) ?? []), s]);
  for (const [project, ss] of sessions) {
    add(project, `- ${ss.length} Claude Code session(s), by first prompt:`);
    for (const s of ss.slice(0, 25)) add(project, `  - ${when(s.at)}"${s.first || "(slash commands only)"}" (${s.prompts} prompt${s.prompts === 1 ? "" : "s"})`);
    if (ss.length > 25) add(project, `  - …and ${ss.length - 25} more`);
  }

  const lines = [`Period: ${period.label} (${period.kind})`, `Totals: ${countsLine(countFacts(days))}`];
  for (const [project, ls] of byProject) lines.push("", `## ${project}`, ...ls);
  return lines.join("\n");
}

// ── Writing ────────────────────────────────────────────────────────────────

const RULES = () => prompt("log-rules");

const DAY_PROMPT = (facts: string) => prompt("log-day", { facts, rules: RULES() });

const ROLLUP_PROMPT = (kind: "week" | "month", facts: string) =>
  prompt("log-rollup", { kind, facts, rules: RULES(), words: kind === "week" ? 350 : 500, highlights: kind === "week" ? "3-5" : "4-7" });

const SIGNOFF_PROMPT = (facts: string, pace: string) => prompt("log-signoff", { facts, pace, rules: RULES() });

/** plain: the per-project day log. editorial: the sign-off overview with a pace comparison. */
export type LogStyle = "plain" | "editorial";
export type LogEntry = { text: string; writtenAt: Date; hash: string; style: LogStyle };

const logFile = (p: Period) => join(DIR, `${p.key}.md`);
export const factsHash = (facts: string) => createHash("sha1").update(facts).digest("hex").slice(0, 12);

export function loadLog(p: Period): LogEntry | null {
  if (!existsSync(logFile(p))) return null;
  const raw = readFileSync(logFile(p), "utf8");
  const m = raw.match(/<!-- written (\d+) facts (\w+)( editorial)? -->/);
  return { text: raw.replace(/<!--.*?-->/gs, "").trim(), writtenAt: new Date(Number(m?.[1] ?? 0)), hash: m?.[2] ?? "", style: m?.[3] ? "editorial" : "plain" };
}

/**
 * Writes the period's log with Claude Code in print mode. A period with no activity gets a stub, no model call.
 * `editorial` (days only) is the sign-off version; it needs `pace` from paceText.
 */
export async function writeLog(config: Config, period: Period, days: DayFacts[], editorial?: { pace: string }): Promise<LogEntry> {
  const facts = factsText(period, days);
  const style: LogStyle = editorial && period.kind === "day" ? "editorial" : "plain";
  let text: string;
  if (isEmpty(days)) {
    text = `# Nothing recorded\nNo commits, PRs, issue changes or Claude sessions this ${period.kind}.`;
  } else {
    const prompt = style === "editorial" ? SIGNOFF_PROMPT(facts, editorial!.pace) : period.kind === "day" ? DAY_PROMPT(facts) : ROLLUP_PROMPT(period.kind, facts);
    const { stdout } = await execa(claudeBin(config), ["-p", prompt, "--model", config.logModel, "--output-format", "json"], { cwd: homedir(), stdin: "ignore", timeout: 300_000 });
    text = String((JSON.parse(stdout) as { result?: string }).result ?? "").trim();
    if (!text.startsWith("#")) throw new Error(`Log came back malformed: ${text.split("\n")[0]?.slice(0, 100)}`);
  }
  const entry: LogEntry = { text, writtenAt: new Date(), hash: factsHash(facts), style };
  mkdirSync(DIR, { recursive: true });
  writeFileSync(logFile(period), `${text}\n\n<!-- written ${entry.writtenAt.getTime()} facts ${entry.hash}${style === "editorial" ? " editorial" : ""} -->\n`);
  return entry;
}

// ── Sign-off ───────────────────────────────────────────────────────────────

const PACE_DAYS = 7;

/**
 * How the day compares with the PACE_DAYS before it, as plain text for the sign-off prompt: issues closed, PRs merged,
 * commits and Claude sessions from day facts; tokens and agent time from Claude transcripts. Numbers are computed here,
 * so the model only words them. Also returns the day's own facts, gathered in the same ranged pass.
 */
export async function paceFor(config: Config, day: Period, warn: (msg: string) => void = () => {}): Promise<{ days: DayFacts[]; pace: string }> {
  const span: Period = { kind: "day", start: addDays(day.start, -PACE_DAYS), end: day.end, key: `${day.key}-pace`, label: "" };
  const [all, usage] = await Promise.all([
    factsFor(config, span, warn),
    scanUsage(span.start).catch((e: Error) => (warn(`Transcripts: ${e.message}`), [])),
  ]);
  const usageOn = (date: string) => {
    const bs = usage.filter((b) => b.day === date);
    return { tokens: bs.reduce((n, b) => n + totalTokens(b), 0), activeMs: bs.reduce((n, b) => n + b.activeMs, 0) };
  };
  const row = (f: DayFacts) => ({ ...countFacts([f]), ...usageOn(f.date) });
  const today = row(all.at(-1)!);
  const prior = all.slice(0, -1).map(row);

  const metrics: { label: string; get: (r: typeof today) => number; fmt: (n: number) => string }[] = [
    { label: "issues closed", get: (r) => r.done, fmt: String },
    { label: "tokens spent", get: (r) => r.tokens, fmt: fmtTokens },
    { label: "PRs merged", get: (r) => r.merged, fmt: String },
    { label: "commits", get: (r) => r.commits, fmt: String },
    { label: "agent time", get: (r) => r.activeMs, fmt: fmtDuration },
    { label: "Claude sessions", get: (r) => r.sessions, fmt: String },
  ];
  const lines = [`Today vs the previous ${prior.length} days (${prior.filter((r) => r.commits || r.done || r.merged || r.sessions || r.tokens).length} of them active):`];
  for (const m of metrics) {
    const v = m.get(today);
    const vals = prior.map(m.get);
    const avg = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
    const rank = vals.filter((x) => x > v).length + 1;
    const avgText = m.fmt === String ? avg.toFixed(1) : m.fmt(Math.round(avg));
    lines.push(`- ${m.label}: ${m.fmt(v)} (daily average ${avgText}, best ${m.fmt(Math.max(0, ...vals))}; today ranks ${rank} of ${vals.length + 1} days)`);
  }
  return { days: all.slice(-1), pace: lines.join("\n") };
}

// ── Catch-up ───────────────────────────────────────────────────────────────

/** Writes yesterday's log and last week's and month's rollups if missing. Each reads raw facts, so order doesn't matter; safe to run on every start. */
export async function catchUp(config: Config, kinds: PeriodKind[], warn: (msg: string) => void = () => {}): Promise<Period[]> {
  const due = kinds.map((k) => shiftPeriod(periodOf(k), -1));
  const written: Period[] = [];
  for (const p of due) {
    if (existsSync(logFile(p))) continue;
    await writeLog(config, p, await factsFor(config, p, warn));
    written.push(p);
  }
  return written;
}
