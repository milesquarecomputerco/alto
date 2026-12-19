// Data for `alto init`: what to recommend, where each project's repo lives, and the Rex keys.
import { appendFileSync, chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync, symlinkSync, watch, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LinearClient } from "@linear/sdk";
import { execa } from "execa";
import { AGENTS, CONFIG_PATH, configuredClaude, expandHome, findBin, type ProjectConfig, resolveClaude } from "./config.ts";
import * as mcp from "./linear-mcp.ts";
import { viaMcp } from "./linear.ts";
import { childRepos, originOf, projectKind } from "./repos.ts";

/** A team, or one project in a team: one row in the picker and one entry in `projects`. */
export type Pick = {
  team: string;
  teamName: string;
  /** null → the team-level row (any issue in the team) */
  project: string | null;
  open: number;
  /** Completed in the last 30 days */
  done: number;
  /** In a started state now */
  started: number;
  /** owner/name of GitHub repos from PR links on its recent issues, most linked first */
  repos: string[];
};

export const pickKey = (p: { team: string; project?: string | null }) => `${p.team}/${p.project ?? ""}`;
/**
 * A team row covers every issue in the team, with or without a project, except those in a project picked on its own
 * row (SIDE-381): "whole team" when none of its projects is picked, "rest of team" when one is.
 * `projectTeams`: teams with a project picked or configured.
 */
export const pickLabel = (p: { team: string; project?: string | null }, projectTeams?: Set<string>) =>
  p.project ? `${p.team} / ${p.project}` : `${p.team} (${projectTeams?.has(p.team) ? "rest of team" : "whole team"})`;

/** An assigned issue, reduced to what ranking needs. */
export type SetupIssue = { team: string; teamName: string; project: string | null; open: boolean; started: boolean; doneRecently: boolean; repos: string[] };
/** `cycles`: the team uses cycles, so Issues can show its whole cycle (`v`). */
export type SetupTeam = { key: string; name: string; projects: string[]; cycles?: boolean };
export type SetupData = { issues: SetupIssue[]; teams: SetupTeam[]; /** The workspace's name, shown before alto writes to it */ workspace: string };

const DAYS_30 = 30 * 86_400_000;
const OPEN = ["triage", "backlog", "unstarted", "started"];
const ghRepo = (url: string) => url.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1];

// ── Linear ───────────────────────────────────────────────────────────────────

const SETUP_ISSUES = /* GraphQL */ `
  query AltoSetupIssues($since: DateTimeOrDuration!) {
    issues(first: 250, orderBy: updatedAt, filter: { assignee: { isMe: { eq: true } }, or: [{ state: { type: { in: ["triage", "backlog", "unstarted", "started"] } } }, { updatedAt: { gte: $since } }] }) {
      nodes {
        completedAt
        state { type }
        team { key name }
        project { name }
        parent { project { name } }
        attachments(first: 10) { nodes { sourceType url } }
      }
    }
  }
`;

const SETUP_TEAMS = /* GraphQL */ `
  query AltoSetupTeams {
    viewer { organization { name } teams(first: 50) { nodes { key name cyclesEnabled projects(first: 50, filter: { status: { type: { nin: ["completed", "canceled"] } } }) { nodes { name } } } } }
  }
`;

async function fetchViaApi(): Promise<SetupData> {
  const client = new LinearClient({ apiKey: process.env.LINEAR_API_KEY }).client;
  type RawIssue = {
    completedAt: string | null; state: { type: string }; team: { key: string; name: string }; project: { name: string } | null;
    parent: { project: { name: string } | null } | null; attachments: { nodes: { sourceType: string | null; url: string }[] };
  };
  type RawTeams = { viewer: { organization: { name: string }; teams: { nodes: { key: string; name: string; cyclesEnabled: boolean; projects: { nodes: { name: string }[] } }[] } } };
  const since = new Date(Date.now() - DAYS_30);
  const [issues, teams] = await Promise.all([
    client.rawRequest<{ issues: { nodes: RawIssue[] } }, { since: string }>(SETUP_ISSUES, { since: since.toISOString() }),
    client.rawRequest<RawTeams, Record<string, never>>(SETUP_TEAMS),
  ]);
  return {
    issues: issues.data!.issues.nodes.map((n) => ({
      team: n.team.key,
      teamName: n.team.name,
      project: n.project?.name ?? n.parent?.project?.name ?? null,
      open: OPEN.includes(n.state.type),
      started: n.state.type === "started",
      doneRecently: !!n.completedAt && new Date(n.completedAt) >= since,
      repos: n.attachments.nodes.filter((a) => a.sourceType === "github").flatMap((a) => ghRepo(a.url) ?? []),
    })),
    teams: teams.data!.viewer.teams.nodes.map((t) => ({ key: t.key, name: t.name, projects: t.projects.nodes.map((p) => p.name), cycles: t.cyclesEnabled })),
    workspace: teams.data!.viewer.organization.name,
  };
}

/** "Side Projects'" / "Web's", joined: "v in Issues shows Web and Side Projects' whole cycle". */
export function teamsPossessive(names: string[]): string {
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
  return list.endsWith("s") ? `${list}'` : `${list}'s`;
}

export async function fetchSetupData(): Promise<SetupData> {
  return viaMcp() ? mcp.fetchSetupData() : fetchViaApi();
}

/** Preselected in the picker: something in progress or done in 30 days. A backlog alone doesn't count. */
export const isActive = (p: Pick) => p.started > 0 || p.done > 0;

/** Teams and projects with assigned issues, most active first. */
export function recommend(data: SetupData): Pick[] {
  const rows = new Map<string, Pick & { counts: Map<string, number> }>();
  for (const i of data.issues) {
    if (!i.open && !i.doneRecently) continue;
    const key = pickKey(i);
    const row = rows.get(key) ?? { team: i.team, teamName: i.teamName, project: i.project, open: 0, done: 0, started: 0, repos: [], counts: new Map() };
    if (i.open) row.open++;
    if (i.started) row.started++;
    if (i.doneRecently) row.done++;
    for (const r of i.repos) row.counts.set(r, (row.counts.get(r) ?? 0) + 1);
    rows.set(key, row);
  }
  return [...rows.values()]
    .map(({ counts, ...r }) => ({ ...r, repos: [...counts].sort((a, b) => b[1] - a[1]).map(([repo]) => repo) }))
    .sort((a, b) => b.open + b.done - (a.open + a.done) || b.open - a.open || pickLabel(a).localeCompare(pickLabel(b)));
}

/**
 * Each team's row, then its projects, teams in the order they first appear (SIDE-381). A team with only project rows
 * gets a team row, so working by team is always on offer. That row counts no issues of its own (it isn't preselected),
 * but takes its projects' repos, so the repo step can suggest one.
 */
export function groupByTeam(rows: Pick[]): Pick[] {
  const teams = new Map<string, Pick[]>();
  for (const r of rows) teams.set(r.team, [...(teams.get(r.team) ?? []), r]);
  return [...teams.values()].flatMap((list) => {
    const team = list.find((r) => !r.project) ?? { ...list[0]!, project: null, open: 0, done: 0, started: 0, repos: [...new Set(list.flatMap((r) => r.repos))] };
    return [team, ...list.filter((r) => r.project)];
  });
}

/** Open and done counts for a team row: what it would take, so every issue in the team except those in `taken` projects. */
export const teamTotals = (recs: Pick[], taken: Set<string>) => {
  const totals = new Map<string, { open: number; done: number }>();
  for (const r of recs) {
    if (r.project && taken.has(pickKey(r))) continue;
    const t = totals.get(r.team) ?? { open: 0, done: 0 };
    totals.set(r.team, { open: t.open + r.open, done: t.done + r.done });
  }
  return totals;
};

/** Every team and project I can see, for `tab`: each team's row, then its projects. Counts come from the recommendations. */
export function browseAll(data: SetupData, recs: Pick[]): Pick[] {
  const known = new Map(recs.map((r) => [pickKey(r), r]));
  const row = (team: SetupTeam, project: string | null): Pick =>
    known.get(pickKey({ team: team.key, project })) ?? { team: team.key, teamName: team.name, project, open: 0, done: 0, started: 0, repos: [] };
  return [...data.teams]
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((t) => [row(t, null), ...[...t.projects].sort((a, b) => a.localeCompare(b)).map((p) => row(t, p))]);
}

/** Checks an API key with one `viewer` call, then saves it to ~/.config/alto/.env (0600) for this and later runs. */
export async function saveApiKey(key: string): Promise<string> {
  const viewer = await new LinearClient({ apiKey: key }).viewer;
  const envFile = join(dirname(CONFIG_PATH), ".env");
  mkdirSync(dirname(envFile), { recursive: true });
  const kept = existsSync(envFile) ? readFileSync(envFile, "utf8").split("\n").filter((l) => l && !l.startsWith("LINEAR_API_KEY=")) : [];
  writeFileSync(envFile, [...kept, `LINEAR_API_KEY=${key}`].join("\n") + "\n");
  chmodSync(envFile, 0o600);
  process.env.LINEAR_API_KEY = key;
  return viewer.name;
}

export const linearConnected = () => !!process.env.LINEAR_API_KEY || mcp.hasLogin();

// ── Repos ────────────────────────────────────────────────────────────────────

const home = homedir();
/** Where people usually keep code; ~/Developer is Xcode's default, ~/Documents/GitHub is GitHub Desktop's. */
export const REPO_ROOTS = ["Projects", "code", "src", "dev", "Developer", "Documents/GitHub", "GitHub", "repos", "workspace"].map((d) => join(home, d));

export type LocalRepo = {
  path: string;
  name: string;
  /** owner/name of `origin` on GitHub */
  origin?: string;
  /** The first `# ` heading of its README.md, CLAUDE.md or AGENTS.md: often the product's name when the folder isn't */
  title?: string;
  /** Not a git repo: a folder the agent works in directly, or one holding repos. "claude" when found in Claude's history */
  folder?: "claude" | "spotlight" | "scan";
  /** A folder of repos: the repos directly inside it */
  repos?: string[];
  /** Has a CLAUDE.md or AGENTS.md: a folder someone set up for agents */
  instructions?: boolean;
  /** Last worked in (ms): its newest commit or checkout for a repo, its newest Claude session for a folder */
  used?: number;
};

/** First `# ` heading of the repo's README.md, CLAUDE.md or AGENTS.md. */
function titleOf(dir: string): string | undefined {
  for (const f of ["README.md", "CLAUDE.md", "AGENTS.md"]) {
    try {
      const h = readFileSync(join(dir, f), "utf8").slice(0, 2000).match(/^#\s+(.+?)\s*$/m)?.[1];
      if (h) return h;
    } catch {}
  }
  return undefined;
}

const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

const mtime = (p: string) => statSync(p, { throwIfNoEntry: false })?.mtimeMs;
/** .git/logs/HEAD changes on every commit, checkout and pull; .git/HEAD when reflogs are off. */
const repoUsed = (p: string) => mtime(join(p, ".git", "logs", "HEAD")) ?? mtime(join(p, ".git", "HEAD"));

const toRepo = (p: string): LocalRepo => ({ path: p, name: basename(p), origin: originOf(p), title: titleOf(p), used: repoUsed(p) });

const hasInstructions = (p: string) => existsSync(join(p, "CLAUDE.md")) || existsSync(join(p, "AGENTS.md"));

/** A folder holding `repos` (names), found by `folder`. */
const toFolder = (p: string, folder: NonNullable<LocalRepo["folder"]>, repos?: string[]): LocalRepo => ({
  path: p, name: basename(p), title: titleOf(p), folder, ...(repos?.length && { repos }), ...(hasInstructions(p) && { instructions: true }),
});

/**
 * Git repos up to two levels under the usual roots (`~/Projects/x`, `~/Projects/personal/x`), plus `cwd` when it's
 * a repo: someone who runs `alto init` from inside a project keeps their code there. The folders passed through on
 * the way that hold repos (`~/Projects/clerk`) come after, as folders of repos; so does `cwd` when it is one.
 */
export function findRepos(roots = REPO_ROOTS, cwd = process.cwd()): LocalRepo[] {
  const out: LocalRepo[] = isDir(join(cwd, ".git")) ? [toRepo(cwd)] : [];
  const folders: LocalRepo[] = [];
  const visit = (dir: string, depth: number) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    const inside: string[] = [];
    for (const e of entries) {
      if (e.startsWith(".") || e === "node_modules") continue;
      const p = join(dir, e);
      if (!isDir(p)) continue;
      if (isDir(join(p, ".git"))) (out.push(toRepo(p)), inside.push(e));
      else if (depth < 2) visit(p, depth + 1);
    }
    if (inside.length && !tooBroad(dir)) folders.push(toFolder(dir, "scan", inside.sort((a, b) => a.localeCompare(b))));
  };
  for (const r of roots) visit(r, 1);
  if (!isDir(join(cwd, ".git")) && !tooBroad(cwd) && !folders.some((f) => f.path === cwd)) {
    const inside = childRepos(cwd).map((c) => c.name);
    if (inside.length) folders.push(toFolder(cwd, "scan", inside));
  }
  return [...out, ...folders].filter((r, i, all) => all.findIndex((o) => o.path === r.path) === i);
}

// --no-ignore: a home folder that's a dotfiles repo often ignores everything in it.
const FD_FLAGS = ["--type", "d", "--ignore-case", "--no-ignore", "--glob", "--absolute-path", "--max-depth", "6", "--exclude", "node_modules"];

/** Folders under home named `name`, case-insensitive: Spotlight on macOS, fd elsewhere. Empty when neither answers. */
async function foldersNamed(name: string): Promise<string[]> {
  const r =
    process.platform === "darwin"
      ? await execa("mdfind", ["-onlyin", home, `kMDItemFSName == "${name}"c && kMDItemContentType == "public.folder"`], { reject: false, timeout: 5000 })
      : await execa(findBin("fd") ? "fd" : "fdfind", [...FD_FLAGS, "--", name.replace(/[\\[\]{}*?]/g, "\\$&"), home], { reject: false, timeout: 5000 });
  return r.stdout.split("\n").map((p) => p.replace(/\/$/, "")).filter(Boolean);
}

/**
 * Clones anywhere on disk of the GitHub repos the picks' PRs came from, found by folder name with Spotlight. Spotlight
 * doesn't index `.git`, so a hit counts only when its origin matches. Empty when Spotlight is off or finds nothing.
 */
export async function spotlightRepos(ghRepos: string[], known: LocalRepo[]): Promise<LocalRepo[]> {
  const have = new Set(known.map((r) => r.path));
  const hits = await Promise.all(
    [...new Set(ghRepos.map((r) => r.toLowerCase()))].map(async (gh) => {
      const name = gh.split("/")[1]!.replace(/"/g, "");
      return (await foldersNamed(name))
        .filter((p) => p && !have.has(p) && !p.includes("/Library/") && !p.includes("/.") && isDir(join(p, ".git")))
        .map(toRepo)
        .filter((l) => l.origin?.toLowerCase() === gh)
        .sort((a, b) => a.path.length - b.path.length);
    }),
  );
  return hits.flat();
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
export const tildify = (p: string) => (p.startsWith(home + "/") ? "~" + p.slice(home.length) : p);

export type RepoSuggestion = {
  path: string;
  /** How it was found, shown beside the path: "PR links", "PRs from 3 repos", "folder name", "repo title", "similar name", "you run Claude here"… */
  source: string;
};

/** A folder from Claude's history says so; anything else says how its name matched. */
const sourceOf = (l: LocalRepo, byName: string) => (l.folder === "claude" ? "you run Claude here" : byName);

/**
 * A folder of repos with this many or more is a code root (`~/Projects/personal`), not one project's repos: suggested
 * only on strong evidence (PR links, Claude history), never by name alone.
 */
const BROAD_REPOS = 10;

/** The deepest folder containing every path. */
function commonFolder(paths: string[]): string {
  let common = dirname(paths[0]!);
  while (!paths.every((p) => p.startsWith(common + "/"))) common = dirname(common);
  return common;
}

/**
 * PRs from 2+ local repos: the closest folder holding them all, when it's a folder of repos (they may sit deeper) and
 * not home or above a code root. Strong evidence, so it can be a broad folder.
 */
function prFolder(pick: Pick, repos: LocalRepo[]): RepoSuggestion | undefined {
  const linked = [...new Set(pick.repos.flatMap((r) => repos.filter((l) => !l.folder && l.origin?.toLowerCase() === r.toLowerCase()).map((l) => l.path)))];
  if (linked.length < 2) return undefined;
  const folder = commonFolder(linked);
  if (folder === home || !folder.startsWith(home + "/") || REPO_ROOTS.some((r) => r.startsWith(folder + "/")) || projectKind(folder) !== "repos") return undefined;
  return { path: tildify(folder), source: `PRs from ${linked.length} repos` };
}

/**
 * Strongest evidence first: the folder holding the clones of 2+ repos its recent PRs came from; the one clone they
 * came from; then a repo, a folder from Claude's history, then any other folder, named like the project (or team).
 * Folders with a CLAUDE.md or AGENTS.md rank first among folders. A broad folder of repos never matches by name.
 */
export function suggestRepo(pick: Pick, repos: LocalRepo[]): RepoSuggestion | undefined {
  const multi = prFolder(pick, repos);
  if (multi) return multi;
  for (const r of pick.repos) {
    const hit = repos.find((l) => !l.folder && l.origin?.toLowerCase() === r.toLowerCase());
    if (hit) return { path: tildify(hit.path), source: "PR links" };
  }
  // Repos before folders: a repo named like the project is the stronger match.
  const folders = repos.filter((l) => l.folder && (l.repos?.length ?? 0) < BROAD_REPOS);
  const rank = (l: LocalRepo) => (l.folder === "claude" ? 0 : 2) + (l.instructions ? 0 : 1);
  const ranked = [...repos.filter((l) => !l.folder), ...folders.toSorted((a, b) => rank(a) - rank(b))];
  // The project's own name first, then the team's; each by folder name, then by the repo's title ("# Kettle & Comet").
  for (const name of [pick.project, pick.teamName, pick.team].filter((n): n is string => !!n).map(norm)) {
    const hit = ranked.find((l) => norm(l.name) === name) ?? ranked.find((l) => norm(l.name).includes(name) || name.includes(norm(l.name)));
    if (hit) return { path: tildify(hit.path), source: sourceOf(hit, "folder name") };
    const titled = ranked.find((l) => l.title && norm(l.title) === name);
    if (titled) return { path: tildify(titled.path), source: sourceOf(titled, "repo title") };
  }
  // Last resort: a shared word of 4+ letters ("NYC Jazz Guide" → jazz-scraper).
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  const want = new Set([pick.project ?? pick.teamName].flatMap(words));
  const hit = ranked.find((l) => words(l.name).some((w) => want.has(w)));
  return hit && { path: tildify(hit.path), source: sourceOf(hit, "similar name") };
}

/** What a project path is: a git repo (or worktree, whose .git is a file), a folder of repos, a plain folder, or nothing usable. */
export type PathKind = "repo" | "repos" | "folder" | undefined;

const fullPath = (p: string) => expandHome(p.trim().replace(/(.)\/+$/, "$1"));

export const pathKind = (p: string): PathKind => (p.trim() ? projectKind(fullPath(p)) : undefined);

/** A git repo: agents get a worktree per issue. */
export const isRepo = (p: string) => pathKind(p) === "repo";
/** Any folder a project can point at: a repo, a folder of repos or a plain folder. */
export const isFolder = (p: string) => !!pathKind(p);

/** A folder of repos with no CLAUDE.md or AGENTS.md: setup offers to have an agent draft one (SIDE-324). */
export const needsAgentsFile = (p: string) => pathKind(p) === "repos" && !hasInstructions(fullPath(p));

/** Shown beside a valid path, e.g. "5 repos: api, web, … · agents make worktrees in the repos they change". */
export function kindNote(p: string): string | undefined {
  const kind = pathKind(p);
  if (kind === "repo") return "git repo · agents get a worktree per issue";
  if (kind === "folder") return "folder · agents work here directly, without branches or PRs";
  if (kind !== "repos") return undefined;
  const names = childRepos(fullPath(p)).map((r) => r.name);
  const shown = names.length > 3 ? `${names.slice(0, 2).join(", ")}, …` : names.join(", ");
  return `${names.length === 1 ? "1 repo" : `${names.length} repos`}: ${shown} · agents make worktrees in the repos they change`;
}

const isDirFollow = (p: string) => !!statSync(p, { throwIfNoEntry: false })?.isDirectory();

/** Folders too broad to be one project: home, the code roots and their parents. */
const tooBroad = (p: string) => p === home || p === "/" || REPO_ROOTS.some((r) => r === p || r.startsWith(p + "/"));

/** A folder worth suggesting (plain or holding repos): exists, isn't a repo, a repo's subfolder, a worktree, hidden, or too broad. */
const plainFolder = (p: string) => isDirFollow(p) && !tooBroad(p) && !p.includes("/.") && !p.includes("/Library/") && !insideRepo(p);

/** In a git repo, or is one: walks up to home looking for `.git`. */
function insideRepo(p: string): boolean {
  for (let d = p; d.startsWith(home + "/"); d = dirname(d)) if (existsSync(join(d, ".git"))) return true;
  return false;
}

/** The first `"cwd":"…"` in the first 64 KB of a Claude session file. Early lines can be large (hook output), so this reads bytes, not lines. */
function sessionCwd(file: string): string | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const m = buf.subarray(0, n).toString("utf8").match(/"cwd":"((?:[^"\\]|\\.)*)"/);
    return m ? (JSON.parse(`"${m[1]}"`) as string) : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Folders (not git repos, but maybe holding some) you've run Claude in, from the `cwd` of each project's newest session file in
 * ~/.claude/projects. Folder names there are lossy (every non-alphanumeric becomes "-"), so the cwd is read from the file.
 */
export function claudeFolders(dir = join(home, ".claude", "projects")): LocalRepo[] {
  let projects: string[];
  try {
    projects = readdirSync(dir);
  } catch {
    return [];
  }
  const out = new Map<string, LocalRepo>();
  for (const p of projects) {
    // Most aren't plain folders: skip the dashed names of repos' worktrees and temp dirs before reading a file.
    if (p.includes("-claude-worktrees-") || /^-(private|tmp|var)-/.test(p)) continue;
    const pdir = join(dir, p);
    let newest: { f: string; t: number } | undefined;
    try {
      newest = readdirSync(pdir)
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => ({ f, t: statSync(join(pdir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t)[0];
    } catch {}
    const cwd = newest && sessionCwd(join(pdir, newest.f));
    if (cwd && !out.has(cwd) && plainFolder(cwd)) out.set(cwd, { ...toFolder(cwd, "claude", childRepos(cwd).map((c) => c.name)), used: newest!.t });
  }
  return [...out.values()];
}

/** Plain folders anywhere under home named like the picks (project or team names), found with Spotlight. Empty when it's off. */
export async function spotlightFolders(names: string[], known: LocalRepo[]): Promise<LocalRepo[]> {
  const have = new Set(known.map((r) => r.path));
  const hits = await Promise.all(
    [...new Set(names.map((n) => n.replace(/"/g, "").trim()).filter((n) => n.length >= 3))].map(async (name) => {
      return (await foldersNamed(name))
        .filter((p) => p && !have.has(p) && plainFolder(p))
        .sort((a, b) => a.length - b.length)
        .slice(0, 3)
        .map((p) => toFolder(p, "spotlight", childRepos(p).map((c) => c.name)));
    }),
  );
  return hits.flat().filter((r, i, a) => a.findIndex((o) => o.path === r.path) === i);
}

/** Every place a pick's work could live: git repos first, then folders (of repos or plain) from the scan, Claude's history and Spotlight. */
export async function findPlaces(picks: Pick[], cwd = process.cwd()): Promise<LocalRepo[]> {
  const repos = findRepos(undefined, cwd);
  const [extra, claude] = await Promise.all([spotlightRepos(picks.flatMap((p) => p.repos), repos).catch(() => []), Promise.resolve(claudeFolders())]);
  const known = [...repos, ...extra, ...claude];
  const named = await spotlightFolders(
    picks.flatMap((p) => [p.project, p.teamName].filter((n): n is string => !!n)),
    known,
  ).catch(() => []);
  return [...known, ...named];
}

/** Repos and Claude-history folders to offer as new projects when Linear has none to suggest: most recently worked in first. */
export const diskProjects = (places: LocalRepo[], max = 12): LocalRepo[] =>
  places
    .filter((l) => l.folder !== "spotlight" && l.used)
    .sort((a, b) => b.used! - a.used!)
    .slice(0, max);

/** A new project's name: the README/CLAUDE.md title when it's short ("Kettle & Comet"), else the folder's name. */
export const diskProjectName = (l: LocalRepo) => (l.title && l.title.length <= 32 ? l.title : l.name);

/** "3d ago" */
export function ago(ms: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  if (m < 60) return `${m}m ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
  if (m < 60 * 24 * 60) return `${Math.round(m / 1440)}d ago`;
  return `${Math.round(m / 43_200)}mo ago`;
}

/** Where `c` clones a pick's repo: ~/Projects/<name>. */
export const cloneTarget = (ghRepo: string) => `~/Projects/${ghRepo.split("/")[1]}`;

/** `gh repo clone` into cloneTarget; rejects with gh's message. */
export async function cloneRepo(ghRepo: string): Promise<string> {
  const dest = cloneTarget(ghRepo);
  if (existsSync(join(home, dest.slice(2)))) throw new Error(`${dest} already exists`);
  mkdirSync(join(home, "Projects"), { recursive: true });
  const r = await execa("gh", ["repo", "clone", ghRepo, join(home, dest.slice(2))], { reject: false, timeout: 300_000 });
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `gh repo clone ${ghRepo} failed`);
  return dest;
}

/**
 * Tab completion for a path: the longest common extension of the last segment among folders (and files, with `files`)
 * that start with it, plus a "/" when exactly one folder matches. Unchanged when nothing does.
 */
export function completePath(typed: string, files = false): string {
  const full = typed.startsWith("~/") ? join(home, typed.slice(2)) : typed === "~" ? home + "/" : typed;
  const slash = full.lastIndexOf("/");
  if (slash < 0) return typed;
  const dir = full.slice(0, slash + 1);
  const part = full.slice(slash + 1);
  let names: string[];
  try {
    // statSync follows symlinks: ~/Projects may link to another drive.
    names = readdirSync(dir).filter((n) => {
      if (!n.startsWith(part) || (!part.startsWith(".") && n.startsWith("."))) return false;
      const st = statSync(join(dir, n), { throwIfNoEntry: false });
      return st?.isDirectory() || (files && st?.isFile());
    });
  } catch {
    return typed;
  }
  if (!names.length) return typed;
  let common = names[0]!;
  for (const n of names) while (!n.startsWith(common)) common = common.slice(0, -1);
  const folder = names.length === 1 && statSync(join(dir, common)).isDirectory();
  const done = dir + common + (folder ? "/" : "");
  return typed === "~" || typed.startsWith("~/") ? tildify(done) : done;
}

/** The config entry for a pick; an existing entry keeps its other settings (worktrees, setup, teardown…). */
export function toProject(pick: Pick, repo: string, session: string, existing?: ProjectConfig): ProjectConfig {
  const { team: _t, project: _p, repo: _r, session: _s, ...rest } = existing ?? ({} as Partial<ProjectConfig>);
  return { team: pick.team, ...(pick.project && { project: pick.project }), repo, session, ...rest };
}

// ── Agent ────────────────────────────────────────────────────────────────────

export type DetectedAgent = (typeof AGENTS)[number] & { /** Full path when it's on PATH */ path?: string };

/** Every agent preset, with where its CLI is installed. */
/** Claude counts as installed at `claudePath` when it's set. */
export const detectAgents = (): DetectedAgent[] => AGENTS.map((a) => ({ ...a, path: a.bin === "claude" ? resolveClaude(configuredClaude()) : findBin(a.bin) }));

/** The preset to preselect: the configured one, else Claude Code (the others are experimental). -1 for a custom command. */
export function preselectAgent(agents: DetectedAgent[], current?: string): number {
  if (current) return agents.findIndex((a) => a.command === current);
  return Math.max(0, agents.findIndex((a) => !a.experimental));
}

// ── Rex keys ─────────────────────────────────────────────────────────────────

const REX_DIR = join(home, ".config", "rex");
const ALTO_LUA = fileURLToPath(new URL("../rex/alto.lua", import.meta.url));

export function rexKeysInstalled(): boolean {
  const init = join(REX_DIR, "init.lua");
  return existsSync(join(REX_DIR, "alto.lua")) && existsSync(init) && /require\(["']alto["']\)/.test(readFileSync(init, "utf8"));
}

/** Links rex/alto.lua into ~/.config/rex, adds `require("alto")` to init.lua, reloads Rex's config. */
export async function installRexKeys(): Promise<void> {
  mkdirSync(REX_DIR, { recursive: true });
  const link = join(REX_DIR, "alto.lua");
  if (!existsSync(link)) symlinkSync(ALTO_LUA, link);
  const init = join(REX_DIR, "init.lua");
  const body = existsSync(init) ? readFileSync(init, "utf8") : "";
  if (!/require\(["']alto["']\)/.test(body)) appendFileSync(init, `${body && !body.endsWith("\n") ? "\n" : ""}-- alto command center (ctrl+0)\nrequire("alto")\n`);
  await execa("rex", ["config", "reload"]);
}

/**
 * Rex reads alto.lua only at startup or on `rex config reload`, so a pull that changes it leaves the old actions
 * running (SIDE-177). Reloads Rex's config now and whenever the linked file changes. Returns a function that stops watching.
 */
export function watchRexKeys(): () => void {
  if (!rexKeysInstalled()) return () => {};
  const reload = () => void execa("rex", ["config", "reload"], { reject: false });
  reload();
  let file: string;
  try {
    file = realpathSync(join(REX_DIR, "alto.lua"));
  } catch {
    return () => {};
  }
  // Watch the folder, not the file: git replaces files by renaming, which ends a watch on the old one.
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(dirname(file), (_, name) => {
    if (name !== basename(file)) return;
    clearTimeout(timer);
    timer = setTimeout(reload, 500);
  });
  watcher.on("error", () => watcher.close());
  watcher.unref();
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
