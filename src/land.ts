import { type Config } from "./config.ts";
import { issueWorktrees } from "./cleanup.ts";
import { branchOf, defaultBranch, git } from "./launch.ts";
import { type Issue, markDone } from "./linear.ts";

/** What `M` lands in local mode: the issue's worktree and its commits that the local default branch lacks. */
export type LandPlan = { id: string; worktree: string; repo: string; branch: string; base: string; commits: number };

/** A rebase that stopped on conflicts; it's aborted, so the worktree is as it was. */
export class LandConflict extends Error {}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Checks the issue can land and counts its commits. Throws the reason it can't. */
export async function planLand(config: Config, issue: Issue): Promise<LandPlan> {
  const id = issue.identifier;
  const [w] = await issueWorktrees(config, id);
  if (!w) throw new Error(`${id} has no worktree to land`);
  if (!w.branch) throw new Error(`${id}'s worktree isn't on a branch`);
  if (w.dirty) throw new Error(`${id} has ${plural(w.dirty, "uncommitted file")}; commit or discard them first`);
  const base = branchOf(await defaultBranch(w.repo));
  const hasBase = await git(w.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${base}`]).then(() => true, () => false);
  if (!hasBase) throw new Error(`No local ${base} branch to land ${id} on`);
  const commits = Number((await git(w.path, ["rev-list", "--count", `${base}..HEAD`])).stdout.trim());
  if (!commits) throw new Error(`${id} has no commits that aren't on ${base}`);
  return { id, worktree: w.path, repo: w.repo, branch: w.branch, base, commits };
}

/** The worktree (the main checkout included) that has `branch` checked out, if any. */
async function checkedOutAt(repo: string, branch: string): Promise<string | undefined> {
  const { stdout } = await git(repo, ["worktree", "list", "--porcelain"]);
  const entry = stdout.split("\n\n").find((e) => e.includes(`\nbranch refs/heads/${branch}\n`) || e.endsWith(`\nbranch refs/heads/${branch}`));
  return entry?.match(/^worktree (.+)$/m)?.[1];
}

const firstLine = (e: unknown) => ((e as { stderr?: string }).stderr || (e as Error).message).trim().split("\n")[0];

/**
 * Rebases the issue's branch onto the local default branch in its worktree, then fast-forwards that branch to it.
 * Never fetches or pushes. Conflicts abort the rebase and throw LandConflict.
 */
export async function land(plan: LandPlan): Promise<void> {
  try {
    await git(plan.worktree, ["rebase", "--quiet", plan.base]);
  } catch (e) {
    // REBASE_HEAD only exists while a rebase is stopped on a conflict.
    const stopped = await git(plan.worktree, ["rev-parse", "--verify", "--quiet", "REBASE_HEAD"]).then(() => true, () => false);
    await git(plan.worktree, ["rebase", "--abort"]).catch(() => {});
    if (stopped) throw new LandConflict(`${plan.id} conflicts with ${plan.base}; nothing landed`);
    throw new Error(`Couldn't rebase ${plan.id} onto ${plan.base}: ${firstLine(e)}`);
  }
  // A checked-out base has to move with its files, so merge there (git refuses if it would overwrite local edits).
  // Otherwise only the ref moves; `fetch .` refuses anything but a fast-forward.
  const holder = await checkedOutAt(plan.repo, plan.base);
  try {
    if (holder) await git(holder, ["merge", "--ff-only", "--quiet", plan.branch]);
    else await git(plan.repo, ["fetch", "--quiet", ".", `${plan.branch}:${plan.base}`]);
  } catch (e) {
    throw new Error(`Rebased ${plan.id}, but couldn't fast-forward ${plan.base}${holder ? ` in ${holder}` : ""}: ${firstLine(e)}`);
  }
}

/** Lands the plan, then marks the issue Done so autoclose and cleanup take it from there. Returns a warning, if any. */
export async function landIssue(plan: LandPlan, issue: Issue): Promise<string | undefined> {
  await land(plan);
  return markDone(issue).then(
    () => undefined,
    (e: Error) => `Landed ${plan.id} on ${plan.base}, but couldn't mark it Done: ${e.message}`,
  );
}

/** The y/N before landing. */
export const landQuestion = (plan: LandPlan) => `Rebase ${plan.id}'s ${plural(plan.commits, "commit")} onto local ${plan.base} and mark it Done?`;

/** Why an agent's state blocks landing (a rebase rewrites files under it), if it does. */
export const agentBusy = (id: string, state: string | undefined) =>
  state === "working" ? `${id}'s agent is working; land once it's done` : state === "blocked" ? `${id}'s agent is waiting on you; answer it first` : undefined;
