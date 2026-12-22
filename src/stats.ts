import { type Config, expandHome } from "./config.ts";
import type { PR } from "./github.ts";
import type { Issue } from "./linear.ts";
import { type Tokens, totalTokens, type UsageBucket } from "./usage.ts";

export function fmtTokens(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

export function fmtDuration(ms: number) {
  const m = Math.round(ms / 60_000);
  if (!m) return ms ? "<1m" : "0m";
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export type StatsRange = "today" | "7d" | "30d";
export const RANGES: { id: StatsRange; label: string; days: number }[] = [
  { id: "today", label: "Today", days: 1 },
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
];

/** Local midnight at the start of the range. */
export function rangeStart(range: StatsRange, now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - (RANGES.find((r) => r.id === range)!.days - 1));
  d.setHours(0, 0, 0, 0);
  return d;
}

export type Line = Tokens & { issues: number; prs: number; activeMs: number };

export type Metric = "tokens" | "time" | "issues" | "prs";
export const metricValue = (l: Line, m: Metric) => (m === "tokens" ? totalTokens(l) : m === "time" ? l.activeMs : m === "issues" ? l.issues : l.prs);

export type IssueStat = { id: string; title?: string; project: string; issue?: Issue; done: boolean; line: Line };
export type Stats = {
  /** Every day in the range, oldest first */
  days: string[];
  total: Line;
  /** Most tokens first */
  projects: { name: string; line: Line }[];
  issues: IssueStat[];
  /** One project on one day */
  cell: (day: string, project: string) => Line | undefined;
};

export type StatsInput = {
  usage: UsageBucket[];
  done: Issue[];
  merged: PR[];
  repoProjects: Map<string, string>;
  /** Issues named by a branch, worktree or PR that are neither open nor in `done` (see fetchIssuesById) */
  others: Issue[];
};

export const emptyLine = (): Line => ({ issues: 0, prs: 0, activeMs: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
const addUsage = (l: Line, b: UsageBucket) => {
  l.input += b.input;
  l.cacheWrite += b.cacheWrite;
  l.cacheRead += b.cacheRead;
  l.output += b.output;
  l.activeMs += b.activeMs;
};
const localDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA");
export const OTHER = "Other";

/**
 * Finds the issue ID in a branch ("user/eng-15-add-stats" → ENG-15), else a worktree folder, else free text
 * (a PR's issue, a commit subject). Only IDs of configured teams count.
 */
export function issueFinder(config: Config) {
  const teams = new Set(config.projects.map((p) => p.team.toLowerCase()));
  return (src: { branch?: string; path?: string; text?: string }) => {
    const id = (
      src.branch?.match(/(?:^|\/)([a-z]+-\d+)(?:-|$)/i) ??
      src.path?.match(/\/\.claude\/worktrees\/([a-z]+-\d+)(?:\/|$)/i) ??
      src.text?.match(/\b([A-Z]+-\d+)\b/)
    )?.[1];
    return id && teams.has(id.split("-")[0]!.toLowerCase()) ? id.toUpperCase() : undefined;
  };
}

export function buildStats(config: Config, range: StatsRange, input: StatsInput, open: Issue[], projectOf: (i: Issue) => string): Stats {
  const issueIn = issueFinder(config);
  // Longest repo path first, so a nested repo wins over its parent folder.
  const repos = config.projects.map((p) => ({ path: expandHome(p.repo), name: p.session })).sort((a, b) => b.path.length - a.path.length);
  const projectOfCwd = (cwd: string) => repos.find((r) => cwd === r.path || cwd.startsWith(r.path + "/"))?.name ?? OTHER;

  const known = new Map<string, Issue>();
  for (const i of [...input.others, ...open.flatMap((i) => [i, ...i.children]), ...input.done]) known.set(i.identifier, i);
  /** The issue's project when the issue is known: several projects can share a repo. Else the repo's. */
  const projectOfWork = (id: string | undefined, fallback: string) => (id && known.has(id) ? projectOf(known.get(id)!) : fallback);

  const days: string[] = [];
  for (let d = rangeStart(range); d <= new Date(); d.setDate(d.getDate() + 1)) days.push(d.toLocaleDateString("en-CA"));
  const cells = new Map<string, Line>();
  const projects = new Map<string, Line>();
  const issues = new Map<string, { project: string; done: boolean; line: Line }>();
  const total = emptyLine();
  const at = <K>(m: Map<K, Line>, k: K) => m.get(k) ?? (m.set(k, emptyLine()), m.get(k)!);
  const cellAt = (day: string, project: string) => at(cells, `${day}\t${project}`);
  const issueAt = (id: string, project: string) => issues.get(id) ?? (issues.set(id, { project, done: false, line: emptyLine() }), issues.get(id)!);

  for (const b of input.usage) {
    const id = issueIn({ branch: b.branch, path: b.cwd });
    const project = projectOfWork(id, projectOfCwd(b.cwd));
    for (const l of [total, cellAt(b.day, project), at(projects, project), ...(id ? [issueAt(id, project).line] : [])]) addUsage(l, b);
  }
  for (const i of input.done) {
    if (!i.completedAt || i.state.type !== "completed") continue;
    const project = projectOf(i);
    for (const l of [total, cellAt(localDay(i.completedAt), project), at(projects, project)]) l.issues++;
    const e = issueAt(i.identifier, project);
    e.done = true;
    e.line.issues++;
  }
  for (const p of input.merged) {
    const project = projectOfWork(p.issue, input.repoProjects.get(p.repo) ?? OTHER);
    for (const l of [total, cellAt(localDay(p.mergedAt!), project), at(projects, project)]) l.prs++;
    if (p.issue) issueAt(p.issue, project).line.prs++;
  }

  const byTokens = (a: Line, b: Line) => totalTokens(b) - totalTokens(a) || b.activeMs - a.activeMs || b.issues - a.issues;
  return {
    days,
    total,
    projects: [...projects].map(([name, line]) => ({ name, line })).sort((a, b) => byTokens(a.line, b.line)),
    issues: [...issues].map(([id, e]) => ({ id, title: known.get(id)?.title, issue: known.get(id), ...e })).sort((a, b) => byTokens(a.line, b.line)),
    cell: (day, project) => cells.get(`${day}\t${project}`),
  };
}
