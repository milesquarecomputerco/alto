import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { type Config, expandHome, otherHome, projectFor, type ProjectConfig, STATE_DIR } from "./config.ts";
import { fetchIssueDetail, type Issue, type IssueDetail, isFinished, markInProgress } from "./linear.ts";
import { prompt, promptTemplate, workflow, workflowStyle } from "./prompts.ts";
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

/**
 * Fetches only the branches a worktree needs. A bare `git fetch origin` pulls every branch, which in a large
 * monorepo (linear-app tracks 13k+) can take far longer than the checkout. Separate calls: a branch that doesn't
 * exist on origin yet would fail the whole fetch. With the default refspec, git also updates origin/<branch>.
 */
async function fetchBranches(repo: string, branches: string[]) {
  await Promise.all(branches.map((b) => git(repo, ["fetch", "origin", "--quiet", b]).catch(() => {})));
}

const branchOf = (remoteRef: string) => remoteRef.replace(/^origin\//, "");

const worktreePath = (repo: string, issue: Issue) => join(repo, ".claude", "worktrees", issue.identifier.toLowerCase());

const WORKTREE_SCRIPT = fileURLToPath(new URL("../bin/alto-worktree", import.meta.url));

/**
 * The shell command that creates the issue's worktree (bin/alto-worktree: fetch, pick the branch, check out). It runs
 * in the agent's pane rather than here, so the tab opens at once; the fetch alone is a network round trip.
 */
async function worktreeAddCommand(repo: string, path: string, issue: Issue): Promise<string> {
  return [WORKTREE_SCRIPT, repo, path, issue.branchName, await defaultBranch(repo)].map(shellQuote).join(" ");
}

/**
 * Runs the project's setup before `command` in a fresh worktree. `;` inside the group so the agent still starts,
 * with the error on screen, if setup fails; the braces keep it behind any `&&` before it (a failed checkout).
 */
const withSetup = (setup: string | undefined, fresh: boolean, command: string) => (setup && fresh ? `{ ${setup}; ${command}; }` : command);

export const tabLabel = (issue: Issue) => {
  const label = `${issue.identifier} ${issue.title}`;
  return label.length > 40 ? label.slice(0, 39) + "…" : label;
};

type Target = { sessionId: string; windowId: string; blockId: string };

/**
 * Opens a pane for the issue in its project's Rex session, types `command` into it, and brings it to the front unless
 * `focus` is false. `before` runs ahead of the `cd` into `cwd` (creating the worktree); the pane then opens in the repo.
 */
async function openAgentPane(issue: Issue, sessionLabel: string, repo: string, cwd: string, mode: LaunchMode, command: string, focus = true, before?: string) {
  const label = tabLabel(issue);
  const { sessionId, created } = await rex.ensureSession(sessionLabel, repo);
  // The worktree doesn't exist yet when `before` creates it, so open the pane in the repo and cd once it does.
  const openIn = existsSync(cwd) ? cwd : repo;
  let target: Target;
  if (created) {
    // A brand-new session already has one empty shell; use it instead of adding a tab or split beside it.
    target = { sessionId, ...(await rex.firstPane(sessionId)) };
    if (mode === "tab") await rex.renameWindow(sessionId, target.windowId, label).catch(() => {});
  } else if (mode === "split") {
    const anchor = await rex.firstPane(sessionId);
    target = await rex.splitBeside(sessionId, anchor.blockId, label, openIn, focus);
  } else {
    target = { sessionId, ...(await rex.newTab(sessionId, label, openIn, focus)) };
  }
  await rex.renameBlock(target.sessionId, target.blockId, issue.identifier).catch(() => {});
  // cd first: a reused fresh-session shell starts in the repo root, not the worktree.
  // Rex starts panes with the account's HOME; under a throwaway one, the agent gets alto's.
  const env = otherHome ? `export HOME=${shellQuote(otherHome)} && ` : "";
  await rex.runInBlock(target.sessionId, target.blockId, `${env}${before ? `${before} && ` : ""}cd ${shellQuote(cwd)} && ${command}`);

  let warning: string | undefined;
  if (focus) await rex.jumpTo(target.sessionId, target.windowId, target.blockId).catch((e: Error) => (warning = e.message));
  return { target, warning };
}

/** The configured project whose repo holds the issue's last worktree, so an issue launched via the repo picker resumes there. */
function launchedProject(issue: Issue, config: Config): ProjectConfig | undefined {
  const prev = readState().launches[issue.identifier];
  if (!prev) return undefined;
  return config.projects.find((p) => {
    const repo = expandHome(p.repo);
    return prev.worktree === repo || prev.worktree.startsWith(join(repo, ".claude", "worktrees") + "/");
  });
}

/** The project an issue launches in: its config match, else the repo it was last launched in. */
export const projectForIssue = (issue: Issue, config: Config) => projectFor(config, issue.team, issue.project) ?? launchedProject(issue, config);

function resolveProject(issue: Issue, config: Config, override?: ProjectConfig) {
  const project = override ?? projectForIssue(issue, config);
  if (!project) throw new Error(`No project in ~/.config/alto/config.json for ${issue.team}${issue.project ? ` / ${issue.project}` : ""}`);
  const repo = expandHome(project.repo);
  if (!existsSync(repo)) throw new Error(`Folder not found: ${project.repo}`);
  return { project, repo };
}

const PROMPT_DIR = join(STATE_DIR, "prompts");

/**
 * The prompt as a shell argument. Multi-line prompts go through a file: `rex send` types the command into the
 * shell, and newlines inside quotes would show as continuation prompts. `"$(cat …)"` passes the file verbatim.
 */
function promptArg(issue: Issue, text: string): string {
  if (!text.includes("\n")) return shellQuote(text);
  mkdirSync(PROMPT_DIR, { recursive: true });
  const file = join(PROMPT_DIR, `${issue.identifier}.md`);
  writeFileSync(file, text + "\n");
  return `"$(cat ${shellQuote(file)})"`;
}

const formatComments = (d: IssueDetail) =>
  d.comments.map((c) => `**${c.author}** (${c.createdAt.slice(0, 10)}):\n${c.body.trim()}`).join("\n\n") || "None.";

/**
 * The launch prompt with the issue inlined, so the agent doesn't need Linear access. Fetches the description and
 * comments only when the template uses them; if that fails, the agent is pointed at the URL instead.
 */
async function launchPrompt(issue: Issue, name: "launch" | "launch-checkout" | "launch-folder", cwd: string, config: Config): Promise<string> {
  // A plain folder has no branch to link: only the style rules, not the branch and PR linking rules.
  const rules = name === "launch-folder" ? workflowStyle(config.linearStyle) : workflow(config.linearStyle);
  const vars: Record<string, string> = { id: issue.identifier, title: issue.title, url: issue.url, branch: issue.branchName, worktree: cwd, workflow: rules };
  if (/\{\{(description|comments)\}\}/.test(promptTemplate(name))) {
    const unavailable = `(Couldn't load from Linear; see ${issue.url})`;
    const detail = await fetchIssueDetail(issue.identifier).catch(() => undefined);
    vars.description = detail ? detail.description.trim() || "None." : unavailable;
    vars.comments = detail ? formatComments(detail) : unavailable;
  }
  return prompt(name, vars);
}

/**
 * Returns a warning when the agent launched but alto couldn't bring it to the front. `focus: false` leaves the new pane in the background.
 * `task` replaces the launch prompt (e.g. fixConflicts). `project` launches in that project's repo when config has none for the issue.
 */
export async function launch(issue: Issue, config: Config, mode: LaunchMode, focus = true, task?: string, override?: ProjectConfig): Promise<{ launch: Launch; warning?: string }> {
  const { project, repo } = resolveProject(issue, config, override);
  // A plain folder (no git) is worked in directly, whatever `worktrees` says.
  const isGit = existsSync(join(repo, ".git"));
  const useWorktree = isGit && project.worktrees !== false;
  const cwd = useWorktree ? worktreePath(repo, issue) : repo;
  const fresh = useWorktree && !existsSync(cwd);
  // Best-effort: a failure here shouldn't block the launch.
  if (useWorktree) await excludeWorktreesDir(repo).catch(() => {});
  const [create, text] = await Promise.all([
    fresh ? worktreeAddCommand(repo, cwd, issue) : undefined,
    task ?? launchPrompt(issue, !isGit ? "launch-folder" : useWorktree ? "launch" : "launch-checkout", cwd, config),
  ]);
  let command = config.agentCommand.replace("{prompt}", () => promptArg(issue, text));
  // Pin the Claude session ID so the issue can be resumed after it's finished and its tab closed.
  const claudeSession = /^claude\b/.test(command) ? randomUUID() : undefined;
  if (claudeSession) command = command.replace(/^claude\b/, `claude --session-id ${claudeSession}`);

  const { target, warning } = await openAgentPane(issue, project.session, repo, cwd, mode, withSetup(project.setup, fresh, command), focus, create);
  // Keeps the reviews already opened, so relaunching an issue with a PR doesn't open it again.
  const { reviewsOpened } = readState().launches[issue.identifier] ?? {};
  const record: Launch = { issue: issue.identifier, url: issue.url, ...target, worktree: cwd, launchedAt: new Date().toISOString(), claudeSession, reviewsOpened };
  saveLaunch(record);
  // After the tab is open: a Linear write is a network round trip, and the agent doesn't need it to start.
  const moved = await markInProgress(issue).then(
    () => undefined,
    (e: Error) => `Couldn't move ${issue.identifier} to In Progress: ${e.message}`,
  );
  return { launch: record, warning: [warning, moved].filter(Boolean).join("; ") || undefined };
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
  const base = await defaultBranch(repo);
  await fetchBranches(repo, [branchOf(base)]);
  await git(repo, ["worktree", "prune"]).catch(() => {});
  await git(repo, ["worktree", "add", "--detach", path, base]);
}

/** Reopens a finished issue's Claude conversation in a new pane, sending `task` as its next message if given. Doesn't touch the issue's Linear state. */
export async function resume(issue: Issue, config: Config, mode: LaunchMode, focus = true, task?: string): Promise<{ launch: Launch; warning?: string }> {
  const prev = readState().launches[issue.identifier];
  const claudeSession = prev && claudeSessionFor(prev);
  if (!prev || !claudeSession) throw new Error(`No Claude session recorded for ${issue.identifier}`);
  const { project, repo } = resolveProject(issue, config);
  // Claude looks up --resume IDs by cwd, so the session needs its original folder. If cleanup removed the
  // worktree, rebuild it at the same path from the default branch, where the merged work now lives.
  const rebuilt = !existsSync(prev.worktree);
  if (rebuilt) await restoreWorktree(repo, prev.worktree);

  const command = withSetup(project.setup, rebuilt, `claude --resume ${claudeSession}${task ? ` ${shellQuote(task)}` : ""}`);
  const { target, warning } = await openAgentPane(issue, project.session, repo, prev.worktree, mode, command, focus);
  // Opened on a done issue: autoclose would shut it on the next poll.
  const keepOpen = isFinished(issue.state.type) || undefined;
  const record: Launch = { ...prev, url: issue.url, ...target, claudeSession, closedAt: undefined, worktreeRemovedAt: undefined, keepOpen };
  saveLaunch(record);
  return { launch: record, warning };
}

/** The prompt that has an issue's agent merge the default branch into its branch and resolve the conflicts. One line, so it can be typed into a running agent. */
export async function fixConflictsPrompt(issue: Issue, config: Config): Promise<string> {
  const { repo } = resolveProject(issue, config);
  return prompt("fix-conflicts", { id: issue.identifier, branch: issue.branchName, base: await defaultBranch(repo) }).replace(/\s*\n\s*/g, " ");
}
