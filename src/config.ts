import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export type ProjectConfig = {
  /** Linear team key, e.g. "ENG" */
  team: string;
  /** Linear project name; omit to match any issue in the team */
  project?: string;
  /** Repo path; ~ is expanded */
  repo: string;
  /** Rex session label for this project */
  session: string;
  /** false → agents work in the main checkout instead of a per-issue worktree */
  worktrees?: boolean;
  /** Shell command run in a new worktree before the agent starts, e.g. "./bootstrap-worktree.sh"; reused worktrees skip it */
  setup?: string;
  /** Shell command run in a worktree before alto removes it or closes its finished agent, e.g. "linctl dev stop" */
  teardown?: string;
  /** The repo runs dev stacks with `linctl dev`; Sessions shows each pane's local app URL and `o` opens it */
  linctl?: boolean;
  /** Shell commands run in the repo when the Today brief is written; their output is added to the project's facts (traffic, revenue, error counts…) */
  briefCommands?: string[];
  /** Shown alone when `demoMode` is on, for recording a walkthrough */
  demo?: boolean;
};

/** Where `O` and PR rows open a pull request: GitHub, Linear's review page for it, or that review page in a terminal-browser split. */
export type PrTarget = "github" | "linear" | "terminal";

/** Agent presets for the Settings tab; each fills `agentCommand`. Only Claude gets pinned session IDs (resume) and pane status. */
export const AGENTS = [
  { label: "Claude Code", bin: "claude", command: "claude {prompt}" },
  { label: "Codex", bin: "codex", command: "codex {prompt}" },
  { label: "Pi", bin: "pi", command: "pi {prompt}" },
  { label: "OpenCode", bin: "opencode", command: "opencode --prompt {prompt}" },
] as const;

export type Config = {
  projects: ProjectConfig[];
  /** Command that opens a worktree from Rex (cmd+shift+e), e.g. "cursor"; unset opens Finder */
  editor?: string;
  /** Extra Rex keys that jump back to alto, on top of ctrl+0 and hyper+1, e.g. ["cmd+p", "cmd+enter"]. Read by rex/alto.lua */
  homeKeys?: string[];
  /** Command run in new agent tabs; {prompt} is replaced. The Settings tab sets it from AGENTS */
  agentCommand: string;
  /** Where PRs open: "github", "linear" (its review page) or "terminal" (like "linear", in a terminal-browser split beside the agent) */
  prTarget: PrTarget;
  /** When a launched issue's PR syncs to Linear, open its review page in a terminal-browser split beside the agent, once per PR */
  autoOpenReview: boolean;
  /** terminal-browser splits (the PR with prTarget "terminal", the worktree preview) open maximized; cmd+shift+option+r opens the PR the other way */
  zoomBrowser: boolean;
  /** Close an agent's pane (or its tab) once its issue is Done or Canceled */
  autoCloseDone: boolean;
  /** Status icon before each group title (In Progress, Working…); false for a more minimal view */
  groupIcons: boolean;
  /** Issues and Backlog start with sub-issues only: each parent swapped for its open sub-issues assigned to me (`f` flips it) */
  subIssuesOnly: boolean;
  /** Remove a finished issue's worktree and local branch once its work is merged and nothing is open in it */
  cleanWorktrees: boolean;
  /** Days a worktree with no issue (made by `claude -w`, an agent, by hand) sits idle before it's removed (no commits ahead) or listed as stale */
  staleWorktreeDays: number;
  /** Model for quick capture (`n`); a small one keeps it fast */
  captureModel: string;
  /** Quick capture starts work on the new issues in the background (like `b`); `tab` flips it per note */
  captureAutoStart: boolean;
  /** Extra guideline files inlined into the capture prompt after the built-in workflow (title style, team table…); ~ is expanded */
  guidelines: string[];
  /** Model that writes the Today brief; a stronger writer is worth the wait (it's cached daily) */
  briefModel: string;
  /** Write yesterday's log and last week's/month's rollups in the background when missing */
  autoLog: boolean;
  /** Model that writes the daily log and its weekly/monthly rollups */
  logModel: string;
  /** Issues, Backlog, Sessions and Today show only projects with `demo: true`. Background work (autoclose, cleanup) still covers every project */
  demoMode: boolean;
};

const home = homedir();
export const CONFIG_PATH = join(process.env.XDG_CONFIG_HOME ?? join(home, ".config"), "alto", "config.json");
export const STATE_DIR = join(process.env.XDG_STATE_HOME ?? join(home, ".local", "state"), "alto");

const DEFAULT_CONFIG: Config = {
  agentCommand: "claude {prompt}",
  prTarget: "github",
  autoOpenReview: false,
  zoomBrowser: false,
  autoCloseDone: true,
  groupIcons: true,
  subIssuesOnly: false,
  cleanWorktrees: true,
  staleWorktreeDays: 7,
  captureModel: "haiku",
  captureAutoStart: false,
  guidelines: [],
  briefModel: "sonnet",
  autoLog: true,
  logModel: "sonnet",
  demoMode: false,
  projects: [],
};

/** A program's full path from PATH, or undefined when it isn't installed. */
export const findBin = (bin: string) =>
  (process.env.PATH ?? "")
    .split(delimiter)
    .map((dir) => dir && join(dir, bin))
    .find((p) => p && existsSync(p)) || undefined;

export const expandHome = (p: string) => (p.startsWith("~/") ? join(home, p.slice(2)) : p);

/** What the first run writes: only what's about you. Other settings stay defaults in code, so improved defaults reach existing configs. */
const STARTER = { projects: [] };

export function loadConfig(): Config {
  if (!existsSync(CONFIG_PATH)) {
    mkdirSync(dirname(CONFIG_PATH), { recursive: true });
    writeFileSync(CONFIG_PATH, JSON.stringify(STARTER, null, 2) + "\n");
    return DEFAULT_CONFIG;
  }
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
}

/** Writes `patch` into config.json, keeping the file's other keys as written. A key set back to its default is dropped, so it follows future defaults. */
export function saveConfig(patch: Partial<Config>): Config {
  const next = { ...(existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, "utf8")) : {}), ...patch };
  for (const key of Object.keys(patch) as (keyof Config)[]) {
    if (key !== "projects" && JSON.stringify(next[key]) === JSON.stringify(DEFAULT_CONFIG[key])) delete next[key];
  }
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n");
  return { ...DEFAULT_CONFIG, ...next };
}

/** Projects as written in config.json (not the defaults); empty when there's no config yet. */
export const configuredProjects = (): ProjectConfig[] => (existsSync(CONFIG_PATH) ? (JSON.parse(readFileSync(CONFIG_PATH, "utf8")).projects ?? []) : []);

/** Most specific match wins: team+project, then team alone. */
export function projectFor(config: Config, team: string, project?: string | null): ProjectConfig | undefined {
  return (
    config.projects.find((p) => p.team === team && p.project && p.project === project) ??
    config.projects.find((p) => p.team === team && !p.project)
  );
}
