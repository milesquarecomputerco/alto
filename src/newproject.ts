// Creates what a project is missing when it's added: its folder, GitHub repo and Linear project (SIDE-428).
// `a` in Settings and `alto new` share it. Each step checks what's already there, so a failed run can be retried.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { execa } from "execa";
import { configuredProjects, expandHome, type ProjectConfig, saveConfig } from "./config.ts";
import { type Pick, pathKind, toProject } from "./init.ts";
import { git } from "./launch.ts";
import { createProject, findProject } from "./linear.ts";
import { originOf } from "./repos.ts";

/** The most common value; the first seen wins a tie. */
function mostCommon(values: string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const ownProjects = (projects: ProjectConfig[]) => projects.filter((p) => !p.demo);

/** Where new folders go: beside most of the configured projects' repos (each counted once), else ~/Projects. */
export const newProjectRoot = (projects = configuredProjects()): string =>
  mostCommon([...new Set(ownProjects(projects).map((p) => p.repo.replace(/\/+$/, "")))].map(dirname)) ?? "~/Projects";

/** The team most projects are in: offered first for a new one. */
export const usualTeam = (projects = configuredProjects()): string | undefined => mostCommon(ownProjects(projects).map((p) => p.team));

/** "Kettle & Comet" → "kettle-comet"; empty when the name has no letters or digits to use. */
export const slugOf = (name: string) =>
  name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** "tide pool" → "Tide Pool"; a name typed with any capitals is kept as is. */
export const titled = (typed: string) => {
  const name = typed.trim().replace(/\s+/g, " ");
  return name === name.toLowerCase() ? name.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()) : name;
};

export const newProjectFolder = (name: string) => `${newProjectRoot()}/${slugOf(name) || "new-project"}`;

/** Tab completion leaves a trailing slash. */
export const cleanPath = (p: string) => p.trim().replace(/(.)\/+$/, "$1");

/** Can be created: an absolute path that's free, in a folder that exists (so a typo higher up isn't created). */
export const canCreate = (path: string) => {
  const full = expandHome(cleanPath(path));
  return full.startsWith("/") && !existsSync(full) && pathKind(dirname(full)) !== undefined;
};

/** My GitHub repo with this name ("me/mochi"), or undefined when there's none. Rejects when gh can't tell. */
export async function myRepo(name: string): Promise<string | undefined> {
  const r = await execa("gh", ["repo", "view", name, "--json", "nameWithOwner", "-q", ".nameWithOwner"], { reject: false, timeout: 30_000 });
  if (r.exitCode === 0) return r.stdout.trim();
  if (/could not resolve to a repository/i.test(r.stderr)) return undefined;
  throw new Error(r.stderr.trim().split("\n")[0] || "Couldn't check GitHub");
}

export type FolderPlan =
  /** Already there, with its GitHub repo when it has one */
  | { kind: "exists"; origin?: string; isRepo: boolean }
  /** To make; cloned when `remote` is a repo of mine with the folder's name */
  | { kind: "create"; remote?: string }
  | { kind: "invalid" };

/** What's at `path` now. `remote` is what `myRepo` found for its name. */
export function planFolder(path: string, remote?: string): FolderPlan {
  const kind = pathKind(path);
  if (kind) return { kind: "exists", isRepo: kind === "repo", origin: kind === "repo" ? originOf(expandHome(cleanPath(path))) : undefined };
  return canCreate(path) ? { kind: "create", remote } : { kind: "invalid" };
}

const firstLine = (e: unknown) => {
  const x = e as { stderr?: string; message: string };
  return (x.stderr?.trim() || x.message).split("\n")[0]!;
};

export type NewProject = {
  pick: Pick;
  /** The Linear project doesn't exist yet */
  isNew: boolean;
  repo: string;
  session: string;
  /** Make a private GitHub repo when the folder has none; off, a new folder stays a plain one */
  github: boolean;
};

/** A new folder with a README, as a git repo with one commit when `asRepo`: worktrees need a commit to branch from. */
async function makeFolder(path: string, name: string, description: string | undefined, asRepo: boolean) {
  mkdirSync(path);
  try {
    writeFileSync(join(path, "README.md"), `# ${name}\n${description ? `\n${description}\n` : ""}`);
    if (!asRepo) return;
    await git(path, ["init", "-q", "-b", "main"]);
    await git(path, ["add", "README.md"]);
    await git(path, ["commit", "-q", "-m", "Initial commit"]);
  } catch (e) {
    // Only what was just made here, so a retry starts clean.
    rmSync(path, { recursive: true, force: true });
    throw new Error(`Couldn't set up ${path}: ${firstLine(e)}`);
  }
}

/** Creates the private GitHub repo and pushes to it. When only the push failed last time, pushes again. */
async function publish(path: string) {
  try {
    if (!originOf(path)) await execa("gh", ["repo", "create", basename(path), "--private", "--source", path, "--remote", "origin"], { timeout: 60_000 });
    await execa("git", ["-C", path, "push", "-q", "-u", "origin", "HEAD"], { timeout: 300_000 });
  } catch (e) {
    throw new Error(`Couldn't put ${basename(path)} on GitHub: ${firstLine(e)}`);
  }
}

/** Repos this run of alto made whose first push hasn't gone through yet: a retry pushes them though they have an origin. */
const unpushed = new Set<string>();

/** Makes what's missing, then adds the project to config.json last, so a half-made one never shows up. */
export async function addNewProject(p: NewProject, step: (message: string) => void = () => {}) {
  const { pick } = p;
  const repo = cleanPath(p.repo);
  const path = expandHome(repo);
  const name = pick.project ?? pick.teamName;
  const missing = pathKind(repo) === undefined;
  // Looked up again: the picker leaves out completed projects, and another window may have made this one.
  const found = pick.project && (p.isNew || missing) ? await findProject(pick.team, pick.project) : undefined;

  let project = found?.name ?? pick.project;
  const same = (x: ProjectConfig) => x.team === pick.team && (x.project ?? null) === project;
  if (configuredProjects().some(same)) throw new Error(`${project ?? pick.teamName} is already in alto`);

  if (missing) {
    if (!canCreate(repo)) throw new Error("No folder at that path");
    const remote = p.github ? await myRepo(basename(path)) : undefined;
    if (remote) {
      step(`Cloning ${remote}…`);
      await execa("gh", ["repo", "clone", remote, path], { timeout: 300_000 }).catch((e) => Promise.reject(new Error(`Couldn't clone ${remote}: ${firstLine(e)}`)));
    } else {
      step(`Creating ${repo}…`);
      await makeFolder(path, name, found?.description, p.github);
      if (p.github) unpushed.add(path);
    }
  }
  if (p.github && pathKind(repo) === "repo" && (!originOf(path) || unpushed.has(path))) {
    step(`Creating ${basename(path)} on GitHub…`);
    unpushed.add(path);
    await publish(path);
    unpushed.delete(path);
  }

  if (p.isNew && !found && pick.project) {
    step(`Creating ${pick.project} in Linear…`);
    project = await createProject({ key: pick.team, name: pick.teamName }, pick.project);
  }

  const entry = toProject({ ...pick, project }, repo, p.session.trim());
  return { config: saveConfig({ projects: [...configuredProjects(), entry] }), entry };
}
