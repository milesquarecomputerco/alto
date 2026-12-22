import { existsSync, type FSWatcher, mkdirSync, readFileSync, realpathSync, watch, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";

export type ProjectConfig = {
  /** Linear team key, e.g. "ENG" */
  team: string;
  /** Linear project name; omit to match any issue in the team */
  project?: string;
  /** Folder path: a git repo, a folder of git repos, or a plain folder; ~ is expanded */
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
  /** Shown alone when `demoMode` is on, for recording a walkthrough; hidden when it's off */
  demo?: boolean;
  /** How this project's work lands, overriding the global `land`: "pr" or "local" */
  land?: LandMode;
};

/** How finished work lands: a pushed branch and PR, or (`"local"`) rebased onto the local default branch with `M`, no push or PR. */
export type LandMode = "pr" | "local";

/** Where `O` and PR rows open a pull request: GitHub, Linear's review page for it, or that review page in a terminal-browser split. */
export type PrTarget = "github" | "linear" | "terminal";

/**
 * How agents and capture work and file issues, on top of the always-on linking rules (`prompts/workflow.md`):
 * alto's defaults (`prompts/workflow-style.md`), none, or a guidelines file of your own.
 */
export type LinearStyle = "alto" | "none" | { file: string };

/**
 * Agent presets for setup and the Settings tab; each fills `agentCommand`. Claude Code is the supported one (SIDE-271):
 * the others are experimental, since capture, brief and logs still run `claude -p`, and only Claude panes get status, resume (pinned session IDs), `C` and Stats.
 */
export const AGENTS = [
  { label: "Claude Code", bin: "claude", command: "claude {prompt}", experimental: false },
  { label: "Codex", bin: "codex", command: "codex {prompt}", experimental: true },
  { label: "Pi", bin: "pi", command: "pi {prompt}", experimental: true },
  { label: "OpenCode", bin: "opencode", command: "opencode --prompt {prompt}", experimental: true },
  // `-i` starts an interactive session with the prompt; agy's `--prompt` is print mode
  { label: "Antigravity", bin: "agy", command: "agy -i {prompt}", experimental: true },
] as const;

/** Shown when an experimental agent is picked. */
export const EXPERIMENTAL_AGENT_NOTE = "Experimental: no pane status, resume, C or Stats";

/** Whose issues Backlog lists: assigned to me, unassigned, or everyone's. */
export type BacklogScope = "mine" | "unassigned" | "all";
/** Whose issues the Issues tab starts on: mine, or my teams' current cycle (every assignee). `v` switches for the session. */
export type IssuesScope = "mine" | "cycle";

/** Where `f` files feedback about alto: always this team and project, whatever the note says. */
export type FeedbackConfig = {
  /** Linear team key, e.g. "SIDE" */
  team: string;
  /** Linear project name; omit to file in the team with no project */
  project?: string;
};

export type Config = {
  projects: ProjectConfig[];
  /** `f` files feedback about alto into this team and project with your own Linear; unset, `f` sends it to alto's maintainer through `feedbackUrl` */
  feedback?: FeedbackConfig;
  /** Endpoint `f` sends feedback to when `feedback` is unset (default: alto's maintainer); false turns `f` off */
  feedbackUrl?: string | false;
  /** Command that opens a worktree from Rex (cmd+shift+e), e.g. "cursor"; unset opens Finder */
  editor?: string;
  /** Extra Rex keys that jump back to alto, on top of ctrl+0, e.g. ["cmd+p", "cmd+ctrl+alt+shift+1"] (hyper+1). Read by rex/alto.lua */
  homeKeys?: string[];
  /** Command run in new agent tabs; {prompt} is replaced. The Settings tab sets it from AGENTS */
  agentCommand: string;
  /** The Claude Code CLI: a full path (~ is expanded) or a command on PATH, for a CLI installed elsewhere or behind a wrapper. Shell aliases don't work here; use the path they point to. Replaces the leading `claude` of `agentCommand` too */
  claudePath: string;
  /** Where PRs open: "github", "linear" (its review page) or "terminal" (like "linear", in a terminal-browser split beside the agent) */
  prTarget: PrTarget;
  /** When a launched issue's PR syncs to Linear, open its review page in a terminal-browser split beside the agent, once per PR */
  autoOpenReview: boolean;
  /** When one of my open PRs has merge conflicts, have its issue's agent merge the default branch in and fix them (like `C`), once per conflict */
  autoFixConflicts: boolean;
  /** terminal-browser splits (the PR with prTarget "terminal", the worktree preview) open maximized; cmd+shift+option+r opens the PR the other way */
  zoomBrowser: boolean;
  /** How work lands, unless a project sets its own: "pr" (push, open a PR, `M` merges it) or "local" (no push or PR; `M` rebases the branch onto the local default branch and marks the issue Done) */
  land: LandMode;
  /** Close an agent's pane (or its tab) once its issue is Done or Canceled */
  autoCloseDone: boolean;
  /** Status icon before each group title (In Progress, Working…); false for a more minimal view */
  groupIcons: boolean;
  /** Issues and Backlog start with sub-issues only: each parent swapped for its open sub-issues assigned to me (`F` flips it) */
  subIssuesOnly: boolean;
  /** Backlog starts on this scope: "mine", "unassigned" or "all" of each configured team/project's backlog (`v` changes it for the session) */
  backlogScope: BacklogScope;
  /** Issues starts on "mine" or "cycle" (the configured teams' current cycle, every assignee); `v` switches for the session. Teams without cycles stay on mine */
  issuesScope: IssuesScope;
  /** Remove a finished issue's worktree and local branch once its work is merged and nothing is open in it */
  cleanWorktrees: boolean;
  /** Days a worktree with no issue (made by `claude -w`, an agent, by hand) sits idle before it's removed (no commits ahead) or listed as stale */
  staleWorktreeDays: number;
  /** Model for quick capture (`n`); a small one keeps it fast */
  captureModel: string;
  /** Quick capture starts work on the new issues in the background (like `b`); `tab` flips it per note */
  captureAutoStart: boolean;
  /** Working and filing rules after the linking rules in every launch and capture prompt: "alto" (built-in), "none", or `{ "file": "~/my-linear.md" }` (~ is expanded) */
  linearStyle: LinearStyle;
  /** Extra guideline files inlined into the capture prompt after the built-in workflow (title style, team table…); ~ is expanded */
  guidelines: string[];
  /** Model that writes the Today brief; a stronger writer is worth the wait (it's cached daily) */
  briefModel: string;
  /** Write yesterday's log and last week's/month's rollups in the background when missing */
  autoLog: boolean;
  /** Model that writes the daily log and its weekly/monthly rollups */
  logModel: string;
  /** Issues, Backlog, Sessions and Today show only projects with `demo: true` (and hide them when off). Background work (autoclose, cleanup) still covers every project */
  demoMode: boolean;
};

/** config.json as written: every key optional (defaults fill the rest). `npm run schema` generates config.schema.json from it. */
export type ConfigFile = Partial<Config> & {
  /** JSON Schema for editor autocomplete; alto sets it */
  $schema?: string;
};

const home = homedir();
/** HOME when alto runs under a throwaway one (scripts/clean-room), else undefined. */
export const otherHome = home !== userInfo().homedir ? home : undefined;
export const CONFIG_PATH = join(process.env.XDG_CONFIG_HOME ?? join(home, ".config"), "alto", "config.json");
export const STATE_DIR = join(process.env.XDG_STATE_HOME ?? join(home, ".local", "state"), "alto");

const DEFAULT_CONFIG: Config = {
  agentCommand: "claude {prompt}",
  claudePath: "claude",
  prTarget: "github",
  autoOpenReview: false,
  autoFixConflicts: false,
  zoomBrowser: false,
  land: "pr",
  autoCloseDone: true,
  groupIcons: true,
  subIssuesOnly: false,
  backlogScope: "mine",
  issuesScope: "mine",
  cleanWorktrees: true,
  staleWorktreeDays: 7,
  captureModel: "haiku",
  captureAutoStart: false,
  linearStyle: "alto",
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

/** Shipped beside src/; an absolute path because editors resolve a relative `$schema` against the config's folder. */
export const SCHEMA_PATH = fileURLToPath(new URL("../config.schema.json", import.meta.url));

const writeConfigFile = (file: ConfigFile) => {
  const { $schema: _, ...rest } = file;
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  writeFileSync(CONFIG_PATH, JSON.stringify({ $schema: SCHEMA_PATH, ...rest }, null, 2) + "\n");
};

const readConfigFile = (): ConfigFile => (existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, "utf8")) : {});

/** Each problem as `path: message`, e.g. `projects[0].team: must be string`; empty when the file is valid. */
export function configErrors(file: unknown): string[] {
  const validate = new Ajv({ allErrors: true }).compile(JSON.parse(readFileSync(SCHEMA_PATH, "utf8")));
  if (validate(file)) return [];
  return (validate.errors ?? []).map((e) => {
    const path = e.instancePath
      .split("/")
      .slice(1)
      .map((k) => (/^\d+$/.test(k) ? `[${k}]` : `.${k}`))
      .join("")
      .replace(/^\./, "");
    const where = (key: string) => (path ? `${path}.${key}` : key);
    if (e.keyword === "additionalProperties") return `${where(e.params.additionalProperty)}: unknown key`;
    if (e.keyword === "required") return `${where(e.params.missingProperty)}: required`;
    const allowed = e.keyword === "enum" ? ` (${e.params.allowedValues.map((v: unknown) => JSON.stringify(v)).join(", ")})` : "";
    return `${path || "config"}: ${e.message}${allowed}`;
  });
}

/** What the first run writes: only what's about you. Other settings stay defaults in code, so improved defaults reach existing configs. */
const STARTER: ConfigFile = { projects: [] };

const toConfig = ({ $schema: _, ...rest }: ConfigFile): Config => ({ ...DEFAULT_CONFIG, ...rest });

/** config.json merged over defaults, or each problem with it (unparsable JSON is one problem). */
export type ConfigRead = { config: Config } | { errors: string[] };

function parseConfig(text: string): ConfigRead {
  let file: ConfigFile;
  try {
    file = JSON.parse(text);
  } catch (e) {
    return { errors: [(e as Error).message] };
  }
  const errors = configErrors(file);
  return errors.length ? { errors } : { config: toConfig(file) };
}

/** The config merged over defaults. An invalid file prints each bad field and exits, since nothing downstream checks types. */
export function loadConfig(): Config {
  if (!existsSync(CONFIG_PATH)) {
    writeConfigFile(STARTER);
    return DEFAULT_CONFIG;
  }
  const read = parseConfig(readFileSync(CONFIG_PATH, "utf8"));
  if ("errors" in read) {
    console.error(`${CONFIG_PATH} is invalid:\n${read.errors.map((e) => `  ${e}`).join("\n")}`);
    process.exit(1);
  }
  return read.config;
}

/**
 * Calls `onChange` when config.json's text changes on disk (by hand, an agent, a dotfiles pull; alto's own saves too),
 * with the new config or what's wrong with it. A file that's gone, e.g. mid-replace, is skipped. Returns a stop function.
 */
export function watchConfig(onChange: (read: ConfigRead) => void): () => void {
  const text = () => {
    try {
      return readFileSync(CONFIG_PATH, "utf8");
    } catch {
      return undefined;
    }
  };
  let last = text();
  let timer: NodeJS.Timeout | undefined;
  const watchers = new Map<string, FSWatcher>();
  const check = () => {
    rewatch(); // the symlink may point somewhere new
    const now = text();
    if (now === undefined || now === last) return;
    last = now;
    onChange(parseConfig(now));
  };
  // Watch folders, not the file: editors and git replace files by renaming, which ends a watch on the old one.
  // Both the symlink's folder and its target's, so retargeting the link and editing the target are each seen.
  const rewatch = () => {
    let real = CONFIG_PATH;
    try {
      real = realpathSync(CONFIG_PATH);
    } catch {}
    const files = new Map([CONFIG_PATH, real].map((f) => [dirname(f), basename(f)]));
    for (const [dir, w] of watchers) {
      if (files.has(dir)) continue;
      w.close();
      watchers.delete(dir);
    }
    for (const [dir, file] of files) {
      if (watchers.has(dir)) continue;
      try {
        const w = watch(dir, (_, name) => {
          if (name && name !== file) return;
          clearTimeout(timer);
          timer = setTimeout(check, 300);
        });
        w.on("error", () => (w.close(), watchers.delete(dir)));
        w.unref();
        watchers.set(dir, w);
      } catch {}
    }
  };
  rewatch();
  return () => {
    clearTimeout(timer);
    for (const w of watchers.values()) w.close();
  };
}

/** Writes `patch` into config.json, keeping the file's other keys as written. A key set back to its default is dropped, so it follows future defaults. */
export function saveConfig(patch: Partial<Config>): Config {
  const next: ConfigFile = { ...readConfigFile(), ...patch };
  for (const key of Object.keys(patch) as (keyof Config)[]) {
    if (key !== "projects" && JSON.stringify(next[key]) === JSON.stringify(DEFAULT_CONFIG[key])) delete next[key];
  }
  writeConfigFile(next);
  return toConfig(next);
}

/** The Claude Code CLI to run, ~ expanded. */
export const claudeBin = (config: Pick<Config, "claudePath">) => expandHome(config.claudePath);

/** `claudePath` from config.json, ~ expanded; "claude" when unset or the file can't be read (doctor and setup run with a broken or missing config). */
export function configuredClaude(): string {
  try {
    const path = readConfigFile().claudePath;
    return typeof path === "string" && path ? expandHome(path) : "claude";
  } catch {
    return "claude";
  }
}

/** Where a Claude CLI (a path or a command name, ~ expanded) is, or undefined when it isn't there. */
export const resolveClaude = (bin: string) => (bin.includes("/") ? (existsSync(bin) ? bin : undefined) : findBin(bin));

/** `agentCommand` as written in config.json; undefined when it's unset (the default). */
export const configuredAgentCommand = (): string | undefined => readConfigFile().agentCommand;

/** Projects as written in config.json (not the defaults); empty when there's no config yet. */
export const configuredProjects = (): ProjectConfig[] => readConfigFile().projects ?? [];

/** Most specific match wins: team+project, then team alone. */
export function projectFor(config: Config, team: string, project?: string | null): ProjectConfig | undefined {
  return (
    config.projects.find((p) => p.team === team && p.project && p.project === project) ??
    config.projects.find((p) => p.team === team && !p.project)
  );
}
