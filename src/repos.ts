// What a project folder holds: one git repo, a folder of repos, or plain files. Read at add time and at each launch,
// so a repo added to a folder of repos needs no config change.
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** A git repo (or a worktree, whose .git is a file), a folder with git repos directly inside, or a plain folder. */
export type ProjectKind = "repo" | "repos" | "folder";

const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

export type ChildRepo = { name: string; path: string };

/** Git repos directly inside `folder` (one level deep), by name. Hidden folders and node_modules are skipped. */
export function childRepos(folder: string): ChildRepo[] {
  let entries: string[];
  try {
    entries = readdirSync(folder);
  } catch {
    return [];
  }
  return entries
    .filter((e) => !e.startsWith(".") && e !== "node_modules" && isDir(join(folder, e)) && isDir(join(folder, e, ".git")))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, path: join(folder, name) }));
}

/** undefined when `path` isn't a folder (statSync follows symlinks: ~/code may link to another drive). */
export function projectKind(path: string): ProjectKind | undefined {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  if (existsSync(join(path, ".git"))) return "repo";
  return childRepos(path).length ? "repos" : "folder";
}

/** origin's GitHub owner/name, read from .git/config (no git process per repo). */
export function originOf(repo: string): string | undefined {
  try {
    const cfg = readFileSync(join(repo, ".git", "config"), "utf8");
    const url = cfg.match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/)?.[1];
    return url?.match(/github\.com[:/](.+?)(?:\.git)?\/?$/)?.[1];
  } catch {
    return undefined;
  }
}
