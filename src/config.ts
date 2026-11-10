import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type ProjectConfig = {
  /** Linear team key, e.g. "NYC" */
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
  /** Search Console property (e.g. "sc-domain:example.com"); adds search traffic to the Today brief */
  gscProperty?: string;
};

export type Config = {
  projects: ProjectConfig[];
  /** Command that opens a worktree from Rex (cmd+shift+e), e.g. "cursor"; unset opens Finder */
  editor?: string;
  /** Command run in new agent tabs; {prompt} is replaced */
  agentCommand: string;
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
  /** Guideline files inlined into the capture prompt (title style, team table…); ~ is expanded */
  guidelines: string[];
  /** Model that writes the Today brief; a stronger writer is worth the wait (it's cached daily) */
  briefModel: string;
  /** Write yesterday's log and last week's/month's rollups in the background when missing */
  autoLog: boolean;
  /** Model that writes the daily log and its weekly/monthly rollups */
  logModel: string;
};

const home = homedir();
export const CONFIG_PATH = join(process.env.XDG_CONFIG_HOME ?? join(home, ".config"), "alto", "config.json");
export const STATE_DIR = join(process.env.XDG_STATE_HOME ?? join(home, ".local", "state"), "alto");

// Mirrors agent-kit/guidelines/linear.md
const DEFAULT_CONFIG: Config = {
  agentCommand: "claude {prompt}",
  autoCloseDone: true,
  groupIcons: true,
  subIssuesOnly: false,
  cleanWorktrees: true,
  staleWorktreeDays: 7,
  captureModel: "haiku",
  captureAutoStart: false,
  guidelines: ["~/Projects/personal/adam-portfolio/agent-kit/guidelines/linear.md", "~/Projects/personal/adam-portfolio/agent-kit/guidelines/style.md"],
  briefModel: "sonnet",
  autoLog: true,
  logModel: "sonnet",
  projects: [
    { team: "NYC", repo: "~/Projects/personal/jazz-scraper", session: "NYC Jazz Guide", gscProperty: "sc-domain:nycjazz.guide" },
    { team: "HAR", repo: "~/Projects/personal/harbor", session: "Harbor" },
    { team: "SIDE", project: "Personal Website", repo: "~/Projects/personal/adam-portfolio", session: "Personal Website", worktrees: false },
    { team: "SIDE", project: "Therapist Site", repo: "~/Projects/personal/therapist-site", session: "Therapist Site" },
    { team: "SIDE", project: "Claude Code Daily", repo: "~/Projects/personal/claude-digest", session: "Claude Digest" },
    { team: "SIDE", project: "Fitness App", repo: "~/Projects/personal/sleep-training", session: "Fitness App" },
    { team: "SIDE", project: "Scout", repo: "~/Projects/personal/scout", session: "Scout" },
    { team: "SIDE", project: "Alto", repo: "~/Projects/personal/alto", session: "Alto" },
  ],
};

export const expandHome = (p: string) => (p.startsWith("~/") ? join(home, p.slice(2)) : p);

export function loadConfig(): Config {
  if (!existsSync(CONFIG_PATH)) {
    mkdirSync(dirname(CONFIG_PATH), { recursive: true });
    writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n");
    return DEFAULT_CONFIG;
  }
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_PATH, "utf8")) };
}

/** Most specific match wins: team+project, then team alone. */
export function projectFor(config: Config, team: string, project?: string | null): ProjectConfig | undefined {
  return (
    config.projects.find((p) => p.team === team && p.project && p.project === project) ??
    config.projects.find((p) => p.team === team && !p.project)
  );
}
