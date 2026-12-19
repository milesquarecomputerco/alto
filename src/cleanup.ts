import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";
import { teardownWorktree } from "./devservers.ts";
import { branchOf, defaultBranch, git } from "./launch.ts";
import { fetchStateTypes, isFinished } from "./linear.ts";
import { childRepos, projectKind } from "./repos.ts";
import { closeBlock, closeWindowAndEmptySession, currentBlock, PR_PANE, type RexBlock, type RexSession } from "./rex.ts";
import { type Launch, markClosed, readState, updateState } from "./state.ts";

const MARKER = "/.claude/worktrees/";
/** alto (and agents) symlink node_modules into worktrees; it's not work worth keeping. */
const IGNORABLE = new Set(["?? node_modules"]);
const DAY_MS = 86_400_000;

/** A worktree cleanup won't remove on its own: its work isn't merged, or it has uncommitted files. */
export type StaleWorktree = {
  path: string;
  repo: string;
  /** Issue ID when known, else the folder name */
  name: string;
  branch: string;
  /** Rex session label of the repo's project */
  project: string;
  reason: string;
  /** Commits not on the default branch; the branch is kept on manual removal when > 0 */
  ahead: number;
  dirty: number;
  idleDays: number;
};

export type CleanupResult = {
  removed: string[];
  kept: { issue: string; reason: string }[];
  stale: StaleWorktree[];
  /** Dry run only: worktrees cleanup would have removed (work merged, or idle with nothing to lose). */
  removable: StaleWorktree[];
};

type Worktree = { path: string; repo: string; branch: string; project: string; launch?: Launch };

const repoOf = (worktree: string) => worktree.slice(0, worktree.indexOf(MARKER));
/** Where `alto worktree` puts an issue's worktree in a repo of a folder project. */
const childWorktree = (repo: string, issue: string) => join(repo, ".claude", "worktrees", issue.toLowerCase());
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** commitsAhead is Infinity when git can't compare (e.g. no origin). */
const unmerged = (ahead: number) => (Number.isFinite(ahead) ? plural(ahead, "unmerged commit") : "unmerged commits");

/**
 * Worktrees under .claude/worktrees/ of every configured repo, every repo in a configured folder of repos, and any repo
 * alto launched into or an agent made a worktree in (`alto worktree`), however they were made.
 */
async function listWorktrees(config: Config, launches: Launch[]): Promise<Worktree[]> {
  const projectOf = new Map<string, string>();
  const add = (repo: string, project: string) => void (projectOf.has(repo) || projectOf.set(repo, project));
  for (const p of config.projects) {
    const path = expandHome(p.repo);
    if (projectKind(path) === "repos") for (const c of childRepos(path)) add(c.path, p.session);
    else add(path, p.session);
  }
  for (const l of launches) {
    if (l.worktree.includes(MARKER)) add(repoOf(l.worktree), "");
    for (const r of l.repos ?? []) add(r, "");
  }
  const byPath = new Map(launches.flatMap((l) => [[l.worktree, l] as const, ...(l.repos ?? []).map((r) => [childWorktree(r, l.issue), l] as const)]));

  const lists = await Promise.all(
    [...projectOf].map(async ([repo, project]) => {
      if (!existsSync(repo)) return [];
      const { stdout } = await git(repo, ["worktree", "list", "--porcelain"]).catch(() => ({ stdout: "" }));
      return stdout.split("\n\n").flatMap((entry): Worktree[] => {
        const path = entry.match(/^worktree (.+)$/m)?.[1];
        // prunable = the folder is already gone; git prunes it on its own.
        if (!path?.includes(MARKER) || /^prunable/m.test(entry) || !existsSync(path)) return [];
        const branch = entry.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? "";
        return [{ path, repo: repoOf(path), branch, project, launch: byPath.get(path) }];
      });
    }),
  );
  return lists.flat();
}

/** Issue ID from the launch record, then the folder name (alto's eng-12), then the branch (user/eng-12-…). Only configured teams count. */
function issueOf(w: Worktree, teams: string[]): string | undefined {
  if (w.launch) return w.launch.issue;
  const re = new RegExp(`(?:^|/)((?:${teams.join("|")})-\\d+)(?:-|$)`, "i");
  return (basename(w.path).match(re)?.[1] ?? w.branch.match(re)?.[1])?.toUpperCase();
}

/** Same bytes at the same path in the main checkout, so removing the worktree loses nothing (e.g. AGENTS.md that `next dev` writes everywhere). */
function inMainCheckout(worktree: string, file: string) {
  try {
    const a = readFileSync(join(worktree, file));
    return a.equals(readFileSync(join(repoOf(worktree), file)));
  } catch {
    return false;
  }
}

/**
 * Uncommitted or untracked files, besides the node_modules symlink and untracked files the main checkout has too.
 * No optional locks, so git doesn't rewrite the index (and reset idle time).
 */
async function dirtyFiles(worktree: string) {
  const { stdout } = await git(worktree, ["--no-optional-locks", "status", "--porcelain", "-z"]);
  const fields = stdout.split("\0");
  const files: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i];
    if (!line.trim()) continue;
    // Renames and copies are followed by their source path.
    if (/^[RC]|^.[RC]/.test(line)) i++;
    if (IGNORABLE.has(line.trim())) continue;
    const path = line.slice(3);
    if (line.startsWith("?? ") && !path.endsWith("/") && inMainCheckout(worktree, path)) continue;
    files.push(line);
  }
  return files;
}

/** Days since the last commit, checkout, or staging in this worktree (its git admin dir's HEAD, index, reflog). */
async function idleDays(worktree: string): Promise<number> {
  const gitDir = (await git(worktree, ["rev-parse", "--absolute-git-dir"]).catch(() => null))?.stdout.trim();
  const commit = await git(worktree, ["log", "-1", "--format=%ct"]).then((r) => Number(r.stdout.trim()) * 1000, () => 0);
  const touched = gitDir ? ["HEAD", "index", "logs/HEAD"].map((f) => { try { return statSync(join(gitDir, f)).mtimeMs; } catch { return 0; } }) : [];
  return (Date.now() - Math.max(commit, ...touched)) / DAY_MS;
}

/** Commits on HEAD that origin's default branch lacks, and the local one too: work landed locally (`land: "local"`) counts as merged. */
async function commitsAhead(worktree: string): Promise<number> {
  const base = await defaultBranch(repoOf(worktree));
  const count = (ref: string) => git(worktree, ["rev-list", "--count", `${ref}..HEAD`]).then((r) => Number(r.stdout.trim()), () => Infinity);
  return Math.min(...(await Promise.all([count(base), count(branchOf(base))])));
}

/** A merged PR counts even after a squash-merge, where git can't tell. */
const hasMergedPR = (worktree: string, branch: string) =>
  !!branch &&
  execa("gh", ["pr", "list", "--head", branch, "--state", "merged", "--json", "number", "-q", "length"], { cwd: worktree }).then(
    (r) => Number(r.stdout.trim()) > 0,
    () => false,
  );

/** Removes a worktree and, unless `keepBranch`, its local branch. Marks alto's launch record so resume knows to rebuild it. */
export async function removeWorktree(config: Config, w: { path: string; repo: string; branch: string }, keepBranch = false) {
  await teardownWorktree(config, w.path);
  // The node_modules symlink is untracked, so a plain remove would refuse; callers check for real work first.
  await git(w.repo, ["worktree", "remove", "--force", w.path]);
  if (w.branch && !keepBranch) await git(w.repo, ["branch", "-D", w.branch]).catch(() => {});
  updateState((s) => {
    const launch = Object.values(s.launches).find((l) => l.worktree === w.path && !l.worktreeRemovedAt);
    if (!launch) return false;
    launch.worktreeRemovedAt = new Date().toISOString();
  });
}

const paneIn = (paneCwds: string[], path: string) => paneCwds.some((cwd) => cwd === path || cwd.startsWith(path + "/"));

export const paneCwds = (tree: RexSession[]) => tree.flatMap((s) => s.windows.flatMap((w) => w.blocks.map((b) => b.process?.cwd ?? "")));

/**
 * Removes worktrees whose work is done, along with their local branches. Covers every worktree under .claude/worktrees/,
 * not just ones alto launched. A worktree is never touched while a pane is open in it or while it has uncommitted files.
 * - With a finished issue: removed once its work is merged (PR or default branch); else reported stale.
 * - With an unfinished issue: left alone.
 * - With no issue: removed once its PR merged, or with no commits ahead after `staleWorktreeDays` idle; else stale after that long.
 * Resume recreates removed worktrees, so finished issues stay resumable.
 */
export async function cleanupWorktrees(tree: RexSession[], config: Config, { dryRun = false } = {}): Promise<CleanupResult> {
  const launches = Object.values(readState().launches).filter((l) => !l.worktreeRemovedAt);
  const worktrees = await listWorktrees(config, launches);
  const result: CleanupResult = { removed: [], kept: [], stale: [], removable: [] };
  if (!worktrees.length) return result;

  const teams = [...new Set(config.projects.map((p) => p.team))];
  const issues = new Map(worktrees.map((w) => [w.path, issueOf(w, teams)]));
  const states = await fetchStateTypes([...new Set([...issues.values()].filter((i): i is string => !!i))]);
  const cwds = paneCwds(tree);

  for (const w of worktrees) {
    // Any pane inside the worktree (the agent, a dev server, a shell) means it's still in use.
    if (paneIn(cwds, w.path)) continue;
    const id = issues.get(w.path);
    const state = id ? states.get(id) : undefined;
    // An ID Linear doesn't know (deleted, or a lookalike folder name) is treated as no issue.
    if (state && !isFinished(state)) continue;
    const name = state ? id! : basename(w.path);

    const dirty = (await dirtyFiles(w.path).catch(() => ["(git status failed)"])).length;
    const ahead = await commitsAhead(w.path);
    const idle = await idleDays(w.path);
    // Infinity (unknown) counts as unmerged, so manual removal keeps the branch.
    const entry = (reason: string): StaleWorktree => ({ ...w, name, reason, ahead: Number.isFinite(ahead) ? ahead : 1, dirty, idleDays: Math.floor(idle) });
    const stale = (reason: string) => result.stale.push(entry(reason));
    const remove = async (reason: string) => {
      // Its work is merged (squash-merges still count as ahead), so like a real run it takes the branch too.
      if (dryRun) return void result.removable.push({ ...entry(reason), ahead: 0 });
      await removeWorktree(config, w);
      result.removed.push(name);
    };

    if (state) {
      // Finished issue: the original rule. Reported in the status line and the stale list.
      // Detached worktrees (rebuilt by resume) have no branch to look up, so only the commit check applies.
      const reason = dirty ? plural(dirty, "uncommitted file") : ahead !== 0 && !(await hasMergedPR(w.path, w.branch)) ? unmerged(ahead) : "";
      if (reason) {
        result.kept.push({ issue: name, reason });
        stale(reason);
        continue;
      }
      await remove("merged");
      continue;
    }

    // No issue: nothing says the work is finished, so wait for a merged PR or for it to sit idle.
    const old = idle >= config.staleWorktreeDays;
    if (dirty) {
      if (old) stale(plural(dirty, "uncommitted file"));
      continue;
    }
    if (ahead === 0 && old) await remove("idle, nothing unmerged");
    else if (await hasMergedPR(w.path, w.branch)) await remove("merged");
    else if (old) stale(unmerged(ahead));
  }
  return result;
}

/** Manual removal from the stale list. Refuses while a pane is open in it; keeps the branch when it has unmerged commits. */
export async function removeStaleWorktree(config: Config, w: StaleWorktree, tree: RexSession[]): Promise<string> {
  if (paneIn(paneCwds(tree), w.path)) throw new Error(`A pane is open in ${w.name}'s worktree`);
  await removeWorktree(config, w, w.ahead > 0);
  return w.ahead > 0 && w.branch ? `Removed ${w.name}; kept branch ${w.branch}` : `Removed ${w.name}`;
}

/** Bulk removal after one confirmation. Skips (and reports) any that fail, e.g. a pane opened in one since the scan. */
export async function removeWorktrees(config: Config, list: StaleWorktree[], tree: RexSession[]): Promise<string> {
  const removed: StaleWorktree[] = [];
  const failed: string[] = [];
  for (const w of list)
    await removeStaleWorktree(config, w, tree).then(
      () => removed.push(w),
      (e: Error) => failed.push(`${w.name}: ${e.message}`),
    );
  const kept = removed.filter((w) => w.ahead > 0 && w.branch).length;
  return [
    removed.length && `Removed ${plural(removed.length, "worktree")}${kept ? `; kept ${kept === 1 ? "1 branch" : `${kept} branches`} with unmerged commits` : ""}`,
    failed.length && `skipped ${failed.join("; ")}`,
  ]
    .filter(Boolean)
    .join("; ");
}

/** An issue's worktree, with what removing it would lose. */
export type IssueWorktree = { path: string; repo: string; branch: string; ahead: number; dirty: number };

/**
 * The worktrees under .claude/worktrees/ that belong to `issue` (by launch record, folder or branch name): one for a
 * repo, one per repo the agent changed in a folder of repos.
 */
export async function issueWorktrees(config: Config, issue: string): Promise<IssueWorktree[]> {
  const launches = Object.values(readState().launches).filter((l) => !l.worktreeRemovedAt);
  const teams = [...new Set(config.projects.map((p) => p.team))];
  const mine = (await listWorktrees(config, launches)).filter((w) => issueOf(w, teams) === issue);
  return Promise.all(
    mine.map(async (w) => {
      const dirty = (await dirtyFiles(w.path).catch(() => ["(git status failed)"])).length;
      const ahead = await commitsAhead(w.path);
      // Infinity (unknown) counts as unmerged, so the branch is kept.
      return { path: w.path, repo: w.repo, branch: w.branch, ahead: Number.isFinite(ahead) ? ahead : 1, dirty };
    }),
  );
}

/** The y/n question before a manual close, naming what's lost. */
export function closePrompt(issue: string, agentState: string | undefined, ws: IssueWorktree[]) {
  const dirty = ws.reduce((n, w) => n + w.dirty, 0);
  const kept = [...new Set(ws.filter((w) => w.ahead && w.branch).map((w) => w.branch))];
  const notes = [
    agentState === "working" && "its agent is working",
    agentState === "blocked" && "its agent is waiting on you",
    dirty && `${plural(dirty, "uncommitted file")} will be lost`,
    kept.length && `branch ${kept.join(", ")} is kept${ws.length > 1 ? ` where it has unmerged commits` : ""}`,
  ].filter(Boolean);
  const what = ws.length > 1 ? `its ${ws.length} worktrees` : "its worktree";
  return `${ws.length ? `Close ${issue} and remove ${what}` : `Close ${issue}'s agent`}?${notes.length ? ` ${notes.join("; ")}.` : ""}`;
}

/**
 * Manual close: shuts every pane open in the issue's worktree (agent, dev server, lazygit) plus the agent's own pane and its PR pane,
 * then removes the worktree, keeping the branch when it has unmerged commits. A tab whose panes all close goes with them, and a session whose tabs all close.
 * Never touches alto's own pane. The conversation stays resumable: resume rebuilds the worktree.
 */
export async function closeIssue(config: Config, tree: RexSession[], issue: string, agentBlock: string | undefined, ws: IssueWorktree[]): Promise<string> {
  const self = currentBlock();
  const closing = (b: RexBlock) => b.blockId === agentBlock || ws.some((w) => paneIn([b.process?.cwd ?? ""], w.path));
  let panes = 0;
  for (const s of tree)
    for (const win of s.windows) {
      // A PR pane opened beside the agent goes with it.
      const hasAgent = win.blocks.some((b) => b.blockId === agentBlock);
      const blocks = win.blocks.filter((b) => closing(b) || (hasAgent && b.label === PR_PANE && b.blockId !== self));
      if (!blocks.length) continue;
      if (blocks.some((b) => b.blockId === self)) throw new Error(`alto's own pane is in ${issue}'s worktree`);
      if (blocks.length === win.blocks.length) await closeWindowAndEmptySession(s.sessionId, win.windowId);
      else for (const b of blocks) await closeBlock(s.sessionId, b.blockId);
      panes += blocks.length;
    }
  if (panes) markClosed(issue);
  if (!ws.length) return panes ? `Closed ${issue} (no worktree to remove)` : `${issue} has no open panes or worktree`;
  for (const w of ws) await removeWorktree(config, w, w.ahead > 0);
  const its = ws.length > 1 ? `its ${ws.length} worktrees` : "its worktree";
  const what = panes ? `Closed ${issue} and removed ${its}` : `Removed ${issue}'s ${ws.length > 1 ? `${ws.length} worktrees` : "worktree"}`;
  const kept = [...new Set(ws.filter((w) => w.ahead > 0 && w.branch).map((w) => w.branch))];
  return kept.length ? `${what}; kept branch ${kept.join(", ")}` : what;
}
