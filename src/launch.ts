import { existsSync } from "node:fs";
import { join } from "node:path";
import { execa } from "execa";
import { type Config, expandHome, projectFor } from "./config.ts";
import { type Issue, markInProgress } from "./linear.ts";
import * as rex from "./rex.ts";
import { saveLaunch, type Launch } from "./state.ts";

export type LaunchMode = "tab" | "split";

const git = (cwd: string, args: string[]) => execa("git", ["-C", cwd, ...args]);
const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

async function defaultBranch(repo: string) {
  const r = await git(repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).catch(() => null);
  return r?.stdout.trim() || "origin/main";
}

/** Reuses .claude/worktrees/<id> if present, otherwise creates it on the issue's branch off origin's default branch. */
async function ensureWorktree(repo: string, issue: Issue): Promise<string> {
  const path = join(repo, ".claude", "worktrees", issue.identifier.toLowerCase());
  if (existsSync(path)) return path;
  await git(repo, ["fetch", "origin", "--quiet"]).catch(() => {});
  const branchExists = await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${issue.branchName}`]).then(() => true, () => false);
  if (branchExists) await git(repo, ["worktree", "add", path, issue.branchName]);
  else await git(repo, ["worktree", "add", "-b", issue.branchName, path, await defaultBranch(repo)]);
  return path;
}

export const tabLabel = (issue: Issue) => {
  const label = `${issue.identifier} ${issue.title}`;
  return label.length > 40 ? label.slice(0, 39) + "…" : label;
};

/** Returns a warning when the agent launched but alto couldn't bring it to the front. */
export async function launch(issue: Issue, config: Config, mode: LaunchMode): Promise<{ launch: Launch; warning?: string }> {
  const project = projectFor(config, issue.team, issue.project);
  if (!project) throw new Error(`No project in ~/.config/alto/config.json for ${issue.team}${issue.project ? ` / ${issue.project}` : ""}`);
  const repo = expandHome(project.repo);
  if (!existsSync(repo)) throw new Error(`Repo not found: ${project.repo}`);

  const useWorktree = project.worktrees !== false;
  const cwd = useWorktree ? await ensureWorktree(repo, issue) : repo;
  await markInProgress(issue);

  const label = tabLabel(issue);
  let target: { sessionId: string; windowId: string; blockId: string };
  if (mode === "split") {
    const anchor = rex.currentBlock();
    const anchorSession = rex.currentSession();
    if (!anchor || !anchorSession) throw new Error("Split needs alto running inside Rex");
    target = await rex.splitBeside(anchorSession, anchor, label, cwd);
  } else {
    const sessionId = await rex.ensureSession(project.session, repo);
    target = { sessionId, ...(await rex.newTab(sessionId, label, cwd)) };
  }
  await rex.renameBlock(target.sessionId, target.blockId, issue.identifier).catch(() => {});

  const prompt = useWorktree
    ? `Work on ${issue.identifier}. You're already in its worktree on branch ${issue.branchName}; don't create another.`
    : `Work on ${issue.identifier}. Work in this checkout directly.`;
  await rex.runInBlock(target.sessionId, target.blockId, config.agentCommand.replace("{prompt}", shellQuote(prompt)));

  const record: Launch = { issue: issue.identifier, ...target, worktree: cwd, launchedAt: new Date().toISOString() };
  saveLaunch(record);

  if (mode === "tab") {
    try {
      await rex.jumpTo(target.sessionId, target.windowId, target.blockId);
    } catch (e) {
      return { launch: record, warning: (e as Error).message };
    }
  }
  return { launch: record };
}
