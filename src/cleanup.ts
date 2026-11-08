import { existsSync } from "node:fs";
import { execa } from "execa";
import { defaultBranch, git } from "./launch.ts";
import { fetchStateTypes, isFinished } from "./linear.ts";
import type { RexSession } from "./rex.ts";
import { type Launch, readState, writeState } from "./state.ts";

const MARKER = "/.claude/worktrees/";
/** alto (and agents) symlink node_modules into worktrees; it's not work worth keeping. */
const IGNORABLE = new Set(["?? node_modules"]);

export type CleanupResult = { removed: string[]; kept: { issue: string; reason: string }[] };

const repoOf = (worktree: string) => worktree.slice(0, worktree.indexOf(MARKER));

/** Uncommitted or untracked files, besides the node_modules symlink. */
async function dirtyFiles(worktree: string) {
  const { stdout } = await git(worktree, ["status", "--porcelain"]);
  return stdout.split("\n").filter((l) => l.trim() && !IGNORABLE.has(l.trim()));
}

/**
 * Whether the worktree's work is safely on the default branch. A merged PR counts even after a squash-merge,
 * where git can't tell; otherwise HEAD must have no commits that origin's default branch lacks.
 * Detached worktrees (rebuilt by resume) have no branch to look up, so only the commit check applies.
 */
async function workIsMerged(worktree: string, branch: string): Promise<boolean> {
  const merged = branch && await execa("gh", ["pr", "list", "--head", branch, "--state", "merged", "--json", "number", "-q", "length"], { cwd: worktree })
    .then((r) => Number(r.stdout.trim()) > 0, () => false);
  if (merged) return true;
  const base = await defaultBranch(repoOf(worktree));
  const ahead = await git(worktree, ["rev-list", "--count", `${base}..HEAD`]).then((r) => Number(r.stdout.trim()), () => Infinity);
  return ahead === 0;
}

/**
 * Removes worktrees (and their local branches) for finished issues. A worktree is kept while a pane is open in it,
 * while it has uncommitted files, or while its commits aren't on the default branch yet.
 * Resume recreates removed worktrees, so finished issues stay resumable.
 */
export async function cleanupWorktrees(tree: RexSession[]): Promise<CleanupResult> {
  const launches = Object.values(readState().launches).filter(
    (l): l is Launch => l.worktree.includes(MARKER) && !l.worktreeRemovedAt && existsSync(l.worktree),
  );
  const result: CleanupResult = { removed: [], kept: [] };
  if (!launches.length) return result;

  const states = await fetchStateTypes(launches.map((l) => l.issue));
  const paneCwds = tree.flatMap((s) => s.windows.flatMap((w) => w.blocks.map((b) => b.process?.cwd ?? "")));

  for (const l of launches) {
    const state = states.get(l.issue);
    if (!state || !isFinished(state)) continue;
    // Any pane inside the worktree (the agent, a dev server, a shell) means it's still in use.
    if (paneCwds.some((cwd) => cwd === l.worktree || cwd.startsWith(l.worktree + "/"))) continue;

    const dirty = await dirtyFiles(l.worktree).catch(() => ["(git status failed)"]);
    if (dirty.length) {
      result.kept.push({ issue: l.issue, reason: `${dirty.length} uncommitted file${dirty.length > 1 ? "s" : ""}` });
      continue;
    }
    const branch = (await git(l.worktree, ["branch", "--show-current"]).catch(() => null))?.stdout.trim() ?? "";
    if (!(await workIsMerged(l.worktree, branch))) {
      result.kept.push({ issue: l.issue, reason: "unmerged commits" });
      continue;
    }

    const repo = repoOf(l.worktree);
    // The node_modules symlink is untracked, so a plain remove would refuse; everything else was checked above.
    await git(repo, ["worktree", "remove", "--force", l.worktree]);
    if (branch) await git(repo, ["branch", "-D", branch]).catch(() => {});
    const s = readState();
    if (s.launches[l.issue]) s.launches[l.issue]!.worktreeRemovedAt = new Date().toISOString();
    writeState(s);
    result.removed.push(l.issue);
  }
  return result;
}
