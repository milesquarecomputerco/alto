import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execa } from "execa";
import { type Config, expandHome, projectFor } from "./config.ts";
import { type Issue, markInProgress } from "./linear.ts";
import { prompt } from "./prompts.ts";
import * as rex from "./rex.ts";
import { readState, saveLaunch, type Launch } from "./state.ts";

export type LaunchMode = "tab" | "split";

export const git = (cwd: string, args: string[]) => execa("git", ["-C", cwd, ...args]);
const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export async function defaultBranch(repo: string) {
  const r = await git(repo, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).catch(() => null);
  return r?.stdout.trim() || "origin/main";
}

const WORKTREES_PATTERN = "/.claude/worktrees/";

/** Adds .claude/worktrees/ to the repo's .git/info/exclude so `git add -A` in the main checkout never picks up worktrees. */
async function excludeWorktreesDir(repo: string) {
  const { stdout } = await git(repo, ["rev-parse", "--git-path", "info/exclude"]);
  const file = resolve(repo, stdout.trim());
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = current.split("\n").map((l) => l.trim());
  if (lines.includes(WORKTREES_PATTERN) || lines.includes(WORKTREES_PATTERN.slice(1))) return;
  mkdirSync(dirname(file), { recursive: true });
  const sep = current === "" || current.endsWith("\n") ? "" : "\n";
  appendFileSync(file, `${sep}${WORKTREES_PATTERN}\n`);
}

const refExists = (repo: string, ref: string) => git(repo, ["rev-parse", "--verify", "--quiet", ref]).then(() => true, () => false);

/**
 * Reuses .claude/worktrees/<id> if present, otherwise creates it on the issue's branch: the local one, else
 * origin's (pushed from another machine or a cloud session), else a new one off origin's default branch.
 */
async function ensureWorktree(repo: string, issue: Issue): Promise<string> {
  const path = join(repo, ".claude", "worktrees", issue.identifier.toLowerCase());
  // Best-effort: a failure here shouldn't block the launch.
  await excludeWorktreesDir(repo).catch(() => {});
  if (existsSync(path)) return path;
  await git(repo, ["fetch", "origin", "--quiet"]).catch(() => {});
  const branch = issue.branchName;
  if (await refExists(repo, `refs/heads/${branch}`)) await git(repo, ["worktree", "add", path, branch]);
  else if (await refExists(repo, `refs/remotes/origin/${branch}`)) await git(repo, ["worktree", "add", "--track", "-b", branch, path, `origin/${branch}`]);
  else await git(repo, ["worktree", "add", "-b", branch, path, await defaultBranch(repo)]);
  return path;
}

export const tabLabel = (issue: Issue) => {
  const label = `${issue.identifier} ${issue.title}`;
  return label.length > 40 ? label.slice(0, 39) + "…" : label;
};

type Target = { sessionId: string; windowId: string; blockId: string };

/** Opens a pane for the issue in its project's Rex session, types `command` into it, and brings it to the front unless `focus` is false. */
async function openAgentPane(issue: Issue, sessionLabel: string, repo: string, cwd: string, mode: LaunchMode, command: string, focus = true) {
  const label = tabLabel(issue);
  const { sessionId, created } = await rex.ensureSession(sessionLabel, repo);
  let target: Target;
  if (created) {
    // A brand-new session already has one empty shell; use it instead of adding a tab or split beside it.
    target = { sessionId, ...(await rex.firstPane(sessionId)) };
    if (mode === "tab") await rex.renameWindow(sessionId, target.windowId, label).catch(() => {});
  } else if (mode === "split") {
    const anchor = await rex.firstPane(sessionId);
    target = await rex.splitBeside(sessionId, anchor.blockId, label, cwd, focus);
  } else {
    target = { sessionId, ...(await rex.newTab(sessionId, label, cwd, focus)) };
  }
  await rex.renameBlock(target.sessionId, target.blockId, issue.identifier).catch(() => {});
  // cd first: a reused fresh-session shell starts in the repo root, not the worktree.
  await rex.runInBlock(target.sessionId, target.blockId, `cd ${shellQuote(cwd)} && ${command}`);

  let warning: string | undefined;
  if (focus) await rex.jumpTo(target.sessionId, target.windowId, target.blockId).catch((e: Error) => (warning = e.message));
  return { target, warning };
}

function resolveProject(issue: Issue, config: Config) {
  const project = projectFor(config, issue.team, issue.project);
  if (!project) throw new Error(`No project in ~/.config/alto/config.json for ${issue.team}${issue.project ? ` / ${issue.project}` : ""}`);
  const repo = expandHome(project.repo);
  if (!existsSync(repo)) throw new Error(`Repo not found: ${project.repo}`);
  return { project, repo };
}

/** Returns a warning when the agent launched but alto couldn't bring it to the front. `focus: false` leaves the new pane in the background. */
export async function launch(issue: Issue, config: Config, mode: LaunchMode, focus = true): Promise<{ launch: Launch; warning?: string }> {
  const { project, repo } = resolveProject(issue, config);
  const useWorktree = project.worktrees !== false;
  const cwd = useWorktree ? await ensureWorktree(repo, issue) : repo;
  await markInProgress(issue);

  const text = prompt(useWorktree ? "launch" : "launch-checkout", { id: issue.identifier, branch: issue.branchName });
  let command = config.agentCommand.replace("{prompt}", () => shellQuote(text));
  // Pin the Claude session ID so the issue can be resumed after it's finished and its tab closed.
  const claudeSession = /^claude\b/.test(command) ? randomUUID() : undefined;
  if (claudeSession) command = command.replace(/^claude\b/, `claude --session-id ${claudeSession}`);

  const { target, warning } = await openAgentPane(issue, project.session, repo, cwd, mode, command, focus);
  const record: Launch = { issue: issue.identifier, url: issue.url, ...target, worktree: cwd, launchedAt: new Date().toISOString(), claudeSession };
  saveLaunch(record);
  return { launch: record, warning };
}

/** Claude names a project folder after its cwd with every non-alphanumeric character replaced by "-". */
const claudeProjectDir = (cwd: string) => join(homedir(), ".claude", "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));

/**
 * The Claude session to resume for a launch. Launches from before session IDs were pinned fall back to the
 * newest conversation in the issue's worktree, which only that issue uses.
 */
export function claudeSessionFor(l: Launch): string | undefined {
  if (l.claudeSession) return l.claudeSession;
  if (!l.worktree.includes("/.claude/worktrees/")) return undefined;
  const dir = claudeProjectDir(l.worktree);
  if (!existsSync(dir)) return undefined;
  const newest = readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => ({ f, mtime: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0];
  return newest?.f.replace(/\.jsonl$/, "");
}

/** Rebuilds a removed worktree at its old path, detached at origin's default branch (where merged work lives). */
export async function restoreWorktree(repo: string, path: string) {
  if (!path.includes("/.claude/worktrees/")) throw new Error(`${path} no longer exists`);
  await git(repo, ["fetch", "origin", "--quiet"]).catch(() => {});
  await git(repo, ["worktree", "prune"]).catch(() => {});
  await git(repo, ["worktree", "add", "--detach", path, await defaultBranch(repo)]);
}

/** Reopens a finished issue's Claude conversation in a new pane. Doesn't touch the issue's Linear state. */
export async function resume(issue: Issue, config: Config, mode: LaunchMode, focus = true): Promise<{ launch: Launch; warning?: string }> {
  const prev = readState().launches[issue.identifier];
  const claudeSession = prev && claudeSessionFor(prev);
  if (!prev || !claudeSession) throw new Error(`No Claude session recorded for ${issue.identifier}`);
  const { project, repo } = resolveProject(issue, config);
  // Claude looks up --resume IDs by cwd, so the session needs its original folder. If cleanup removed the
  // worktree, rebuild it at the same path from the default branch, where the merged work now lives.
  if (!existsSync(prev.worktree)) await restoreWorktree(repo, prev.worktree);

  const { target, warning } = await openAgentPane(issue, project.session, repo, prev.worktree, mode, `claude --resume ${claudeSession}`, focus);
  const record: Launch = { ...prev, url: issue.url, ...target, claudeSession, closedAt: undefined, worktreeRemovedAt: undefined };
  saveLaunch(record);
  return { launch: record, warning };
}
