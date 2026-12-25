import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execa } from "execa";
import { claudeBin, type Config, configuredClaude, expandHome, findBin, type LandMode, otherHome, projectFor, type ProjectConfig, STATE_DIR } from "./config.ts";
import { fetchIssueDetail, type Issue, type IssueDetail, isFinished, markInProgress } from "./linear.ts";
import { prompt, promptTemplate, workflow, workflowStyle } from "./prompts.ts";
import * as rex from "./rex.ts";
import { childRepos, originOf, projectKind } from "./repos.ts";
import { readState, recordRepo, saveLaunch, type Launch } from "./state.ts";

export type LaunchMode = "tab" | "split";

export const git = (cwd: string, args: string[]) => execa("git", ["-C", cwd, ...args]);
export const shellQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * `command` with its leading Claude CLI (`claude`, or `bin` itself) swapped for `bin` (claudePath), followed by
 * `flags`; undefined when the command runs another agent.
 */
export function claudeCommand(command: string, bin: string, flags?: string): string | undefined {
  const cmd = expandHome(command);
  const head = ["claude", bin, shellQuote(bin)].find((h) => cmd === h || cmd.startsWith(`${h} `));
  if (head === undefined) return undefined;
  const word = /^[\w./-]+$/.test(bin) ? bin : shellQuote(bin);
  return `${word}${flags ? ` ${flags}` : ""}${cmd.slice(head.length)}`;
}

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

export const branchOf = (remoteRef: string) => remoteRef.replace(/^origin\//, "");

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
  // ALTO_ISSUE tells `alto worktree` which issue the agent is on.
  const env = `${otherHome ? `export HOME=${shellQuote(otherHome)} && ` : ""}export ALTO_ISSUE=${issue.identifier} && `;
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

/** How work lands, and, when Local was asked for but can't apply, why it keeps PRs. */
export type LandDecision = { mode: LandMode; why?: string };

/**
 * How a project's work lands: its own `land`, else the global one. Local landing needs a worktree in a single repo,
 * so a folder of repos, a plain folder or `worktrees: false` keeps PRs, with the reason in `why`.
 */
export function projectLandDecision(project: ProjectConfig | undefined, config: Config): LandDecision {
  if ((project?.land ?? config.land) !== "local") return { mode: "pr" };
  if (!project) return { mode: "pr", why: "no project in config.json matches it" };
  if (project.worktrees === false) return { mode: "pr", why: `${project.session} has "worktrees": false` };
  const kind = projectKind(expandHome(project.repo));
  if (kind === "repo") return { mode: "local" };
  const what = kind === "repos" ? "is a folder of repos" : kind === "folder" ? "isn't a git repo" : "doesn't exist";
  return { mode: "pr", why: `${project.repo} ${what}` };
}

export const projectLand = (project: ProjectConfig | undefined, config: Config): LandMode => projectLandDecision(project, config).mode;

/**
 * How the issue's work lands (`M`, `C`). The mode recorded at launch wins, since that's what the agent was told:
 * an agent launched to land locally opened no PR, and one launched for PRs that has one keeps it.
 */
export function issueLand(issue: Issue, config: Config): LandDecision {
  const launch = readState().launches[issue.identifier];
  if (launch?.land === "local") return { mode: "local" };
  if (launch && issue.prUrls.length) return { mode: "pr" };
  return projectLandDecision(projectForIssue(issue, config), config);
}

/** M's message when the issue lands by PR but has none. */
export const noPrMessage = (id: string, land: LandDecision) =>
  land.why ? `${id} has no linked PR, and can't land locally: ${land.why}` : `${id} has no linked PR`;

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
export function promptArg(name: string, text: string): string {
  if (!text.includes("\n")) return shellQuote(text);
  mkdirSync(PROMPT_DIR, { recursive: true });
  const file = join(PROMPT_DIR, `${name}.md`);
  writeFileSync(file, text + "\n");
  return `"$(cat ${shellQuote(file)})"`;
}

type LaunchPrompt = "launch" | "launch-checkout" | "launch-folder" | "launch-repos";

/** How the agent runs alto: `alto` when it's on PATH, else this checkout's bin/alto. */
const altoCommand = () => (findBin("alto") ? "alto" : shellQuote(fileURLToPath(new URL("../bin/alto", import.meta.url))));

/** Hooks run in `sh`, so `$PPID` there is Claude itself. A question can wait days for its answer; the default timeout is 10 minutes. */
export const questionHook = (args = "") => ({
  matcher: "AskUserQuestion",
  hooks: [{ type: "command", command: `${altoCommand()} question-hook $PPID${args}`, timeout: 7 * 86_400 }],
});

/** A `--settings` flag for a Claude alto starts, through a file for the same reason as promptArg. */
export function settingsFlag(name: string, settings: object): string {
  mkdirSync(STATE_DIR, { recursive: true });
  const file = join(STATE_DIR, `${name}-settings.json`);
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  return `--settings ${shellQuote(file)}`;
}

/**
 * Hands the agent's questions to the captain. Claude merges these hooks with the user's own, but reads only the last
 * `--settings`: an `agentCommand` with one keeps it, and its questions stay in the tab.
 */
const agentSettings = () => settingsFlag("agent", { hooks: { PermissionRequest: [questionHook()] } });

/** `{{repos}}`: each repo in a folder of repos, with its GitHub origin and default branch. Read at launch, so new clones show up. */
async function reposList(folder: string): Promise<string> {
  const lines = await Promise.all(
    childRepos(folder).map(async (r) => {
      const origin = originOf(r.path);
      const base = branchOf(await defaultBranch(r.path));
      return `- ${r.name}${origin ? ` (${origin}` : " (no GitHub origin"}, default branch ${base})`;
    }),
  );
  return lines.join("\n") || "None found.";
}

const formatComments = (d: IssueDetail) =>
  d.comments.map((c) => `**${c.author}** (${c.createdAt.slice(0, 10)}):\n${c.body.trim()}`).join("\n\n") || "None.";

/**
 * The launch prompt with the issue inlined, so the agent doesn't need Linear access. Fetches the description and
 * comments only when the template uses them; if that fails, the agent is pointed at the URL instead.
 */
async function launchPrompt(issue: Issue, name: LaunchPrompt, cwd: string, config: Config, project: ProjectConfig): Promise<string> {
  // A plain folder has no branch to link: only the style rules, not the branch and PR linking rules.
  const rules = name === "launch-folder" ? workflowStyle(config.linearStyle) : workflow(config.linearStyle, projectLand(project, config));
  const vars: Record<string, string> = { id: issue.identifier, title: issue.title, url: issue.url, branch: issue.branchName, worktree: cwd, workflow: rules, alto: altoCommand() };
  if (promptTemplate(name).includes("{{repos}}")) vars.repos = await reposList(cwd);
  if (/\{\{(description|comments)\}\}/.test(promptTemplate(name))) {
    const unavailable = `(Couldn't load from Linear; see ${issue.url})`;
    const detail = await fetchIssueDetail(issue.identifier).catch(() => undefined);
    vars.description = detail ? detail.description.trim() || "None." : unavailable;
    vars.comments = detail ? formatComments(detail) : unavailable;
  }
  return withAltoNote(prompt(name, vars), issue);
}

/** Appended rather than a placeholder, so prompts people customized, and `--task` prompts, get it too. */
function withAltoNote(text: string, issue: Issue) {
  return `${text}\n\n${prompt("launch-alto", { id: issue.identifier, alto: altoCommand() })}`;
}

/**
 * Returns a warning when the agent launched but alto couldn't bring it to the front. `focus: false` leaves the new pane in the background.
 * `task` replaces the launch prompt (e.g. fixConflicts). `project` launches in that project's repo when config has none for the issue.
 */
export async function launch(issue: Issue, config: Config, mode: LaunchMode, focus = true, task?: string, override?: ProjectConfig): Promise<{ launch: Launch; warning?: string }> {
  const { project, repo } = resolveProject(issue, config, override);
  // A plain folder (no git) is worked in directly, whatever `worktrees` says. In a folder of repos the agent runs
  // in the folder and makes worktrees with `alto worktree` in the repos it changes.
  const kind = projectKind(repo);
  const isGit = kind === "repo";
  const useWorktree = isGit && project.worktrees !== false;
  const cwd = useWorktree ? worktreePath(repo, issue) : repo;
  const fresh = useWorktree && !existsSync(cwd);
  // Best-effort: a failure here shouldn't block the launch.
  if (useWorktree) await excludeWorktreesDir(repo).catch(() => {});
  const [create, text] = await Promise.all([
    fresh ? worktreeAddCommand(repo, cwd, issue) : undefined,
    task ? withAltoNote(task, issue) : launchPrompt(issue, kind === "repos" ? "launch-repos" : !isGit ? "launch-folder" : useWorktree ? "launch" : "launch-checkout", cwd, config, project),
  ]);
  const agent = config.agentCommand.replace("{prompt}", () => promptArg(issue.identifier, text));
  // Pin the Claude session ID so the issue can be resumed after it's finished and its tab closed.
  const session = randomUUID();
  const pinned = claudeCommand(agent, claudeBin(config), `--session-id ${session} ${agentSettings()}`);
  const claudeSession = pinned ? session : undefined;
  const command = pinned ?? agent;

  const { target, warning } = await openAgentPane(issue, project.session, repo, cwd, mode, withSetup(project.setup, fresh, command), focus, create);
  // Keeps the reviews already opened, so relaunching an issue with a PR doesn't open it again, and the repos it
  // already has worktrees in, for PR tracking and cleanup.
  const { reviewsOpened, repos } = readState().launches[issue.identifier] ?? {};
  const land = projectLandDecision(project, config);
  const record: Launch = {
    issue: issue.identifier, url: issue.url, ...target, worktree: cwd, branch: issue.branchName, launchedAt: new Date().toISOString(), claudeSession, reviewsOpened, repos,
    land: land.mode === "local" ? "local" : undefined,
  };
  saveLaunch(record);
  // After the tab is open: a Linear write is a network round trip, and the agent doesn't need it to start.
  const moved = await markInProgress(issue).then(
    () => undefined,
    (e: Error) => `Couldn't move ${issue.identifier} to In Progress: ${e.message}`,
  );
  const prs = land.why && `${issue.identifier} will open a PR, since it can't land locally: ${land.why}`;
  return { launch: record, warning: [warning, prs, moved].filter(Boolean).join("; ") || undefined };
}

/**
 * Setup's offer for a folder of repos with no CLAUDE.md or AGENTS.md (SIDE-324): opens a background tab in the
 * project's Rex session and starts the agent with the draft-agents prompt. It writes AGENTS.md and a CLAUDE.md
 * that imports it, then waits for review in that tab.
 */
export async function draftAgentsFile(folder: string, session: string, agentCommand: string): Promise<void> {
  const repo = expandHome(folder);
  const text = prompt("draft-agents", { folder: repo, repos: await reposList(repo) });
  const agent = agentCommand.replace("{prompt}", () => promptArg(`agents-md-${session.replace(/[^\w-]/g, "_")}`, text));
  const command = claudeCommand(agent, configuredClaude()) ?? agent;
  const { sessionId, created } = await rex.ensureSession(session, repo);
  const target = created ? await rex.firstPane(sessionId) : await rex.newTab(sessionId, "AGENTS.md", repo, false);
  if (created) await rex.renameWindow(sessionId, target.windowId, "AGENTS.md").catch(() => {});
  const env = otherHome ? `export HOME=${shellQuote(otherHome)} && ` : "";
  await rex.runInBlock(sessionId, target.blockId, `${env}cd ${shellQuote(repo)} && ${command}`);
}

/** Claude names a project folder after its cwd with every non-alphanumeric character replaced by "-". */
export const claudeProjectDir = (cwd: string) => join(homedir(), ".claude", "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));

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

  const command = withSetup(project.setup, rebuilt, claudeCommand(`claude --resume ${claudeSession}${task ? ` ${shellQuote(task)}` : ""}`, claudeBin(config), agentSettings())!);
  const { target, warning } = await openAgentPane(issue, project.session, repo, prev.worktree, mode, command, focus);
  // Opened on a done issue: autoclose would shut it on the next poll.
  const keepOpen = isFinished(issue.state.type) || undefined;
  const land = projectLand(project, config) === "local" ? ("local" as const) : undefined;
  const record: Launch = { ...prev, url: issue.url, ...target, claudeSession, closedAt: undefined, worktreeRemovedAt: undefined, keepOpen, land };
  saveLaunch(record);
  return { launch: record, warning };
}

/** The prompt that has an issue's agent merge the default branch into its branch and resolve the conflicts. One line, so it can be typed into a running agent. */
export async function fixConflictsPrompt(issue: Issue, config: Config): Promise<string> {
  const { repo } = resolveProject(issue, config);
  if (issueLand(issue, config).mode === "local") {
    return prompt("fix-conflicts-local", { id: issue.identifier, branch: issue.branchName, base: branchOf(await defaultBranch(repo)) }).replace(/\s*\n\s*/g, " ");
  }
  // In a folder of repos each worktree merges its own repo's default branch.
  const base = projectKind(repo) === "repos" ? "each repo's default branch (in each worktree you made)" : await defaultBranch(repo);
  return prompt("fix-conflicts", { id: issue.identifier, branch: issue.branchName, base }).replace(/\s*\n\s*/g, " ");
}

/** Shows a child process's output on stderr, keeping stdout for `alto worktree`'s one line: the path. */
const toStderr = { stdin: "ignore", stdout: 2, stderr: "inherit", reject: false } as const;

/**
 * `alto worktree <repo>`: the agent in a folder of repos calls this for each repo it changes. Makes
 * `<repo>/.claude/worktrees/<id>` on the issue's branch (bin/alto-worktree: fetch, branch pick, checkout), runs the
 * project's setup in it, and records the repo for PR tracking and cleanup. Returns the worktree's path; an existing
 * one is reused. Progress goes to stderr, so stdout is just the path.
 */
export async function addRepoWorktree(config: Config, id: string, repoArg: string): Promise<string> {
  const launch = readState().launches[id];
  if (!launch) throw new Error(`alto didn't launch ${id}; run this from its agent's pane`);
  // Launches from before `alto worktree` didn't record the branch.
  if (!launch.branch) throw new Error(`No branch recorded for ${id}; relaunch it from alto`);
  const folder = launch.worktree;
  // A name in the project's folder ("api"), else a path from here.
  const named = join(folder, repoArg);
  const repo = existsSync(join(named, ".git")) ? named : resolve(repoArg);
  if (!statSync(join(repo, ".git"), { throwIfNoEntry: false })?.isDirectory()) {
    const names = childRepos(folder).map((r) => r.name);
    throw new Error(`${repoArg} isn't a git repo${names.length ? `. Repos in ${folder}: ${names.join(", ")}` : ""}`);
  }
  const path = join(repo, ".claude", "worktrees", id.toLowerCase());
  if (!existsSync(path)) {
    await excludeWorktreesDir(repo).catch(() => {});
    const add = await execa(WORKTREE_SCRIPT, [repo, path, launch.branch, await defaultBranch(repo)], toStderr);
    if (add.exitCode) throw new Error(`Couldn't create the worktree in ${repo}`);
    // The project's setup runs in each worktree it makes, like a single-repo project's. A failure doesn't undo the worktree.
    const setup = config.projects.find((p) => expandHome(p.repo) === folder)?.setup;
    if (setup) {
      const r = await execa("sh", ["-c", setup], { ...toStderr, cwd: path });
      if (r.exitCode) process.stderr.write(`alto: setup exited ${r.exitCode}\n`);
    }
  }
  recordRepo(id, repo);
  return path;
}
