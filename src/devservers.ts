import { dirname } from "node:path";
import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";

const MARKER = "/.claude/worktrees/";

let misePresent: Promise<boolean> | undefined;
const hasMise = () => (misePresent ??= execa("mise", ["--version"]).then(() => true, () => false));

/**
 * Runs a command in `cwd` with that repo's own tools. alto itself runs outside the repo, so a mise-pinned tool
 * (linear-app's linctl, its Node) is only on PATH when mise resolves it from the repo's folder.
 */
async function runInRepo(cwd: string, file: string, args: string[], timeout: number) {
  return (await hasMise()) ? execa("mise", ["exec", "--", file, ...args], { cwd, timeout }) : execa(file, args, { cwd, timeout });
}

const repoOf = (path: string) => (path.includes(MARKER) ? path.slice(0, path.indexOf(MARKER)) : path);

/**
 * Runs the project's `teardown` (e.g. `linctl dev stop`) in a worktree before it goes away, so its dev servers don't
 * keep holding a port slot. Only inside .claude/worktrees/: never in the main checkout, where the user's own servers run.
 * A folder of repos' teardown runs in each of its repos' worktrees, like its setup. Best-effort: a failure never blocks
 * closing a pane or removing a worktree.
 */
export async function teardownWorktree(config: Config, path: string | undefined) {
  if (!path?.includes(MARKER)) return;
  const repo = repoOf(path);
  const teardown =
    config.projects.find((p) => p.teardown && expandHome(p.repo) === repo)?.teardown ??
    config.projects.find((p) => p.teardown && expandHome(p.repo) === dirname(repo))?.teardown;
  if (!teardown) return;
  // linctl dev stop waits up to 30s for the slot to free.
  await runInRepo(path, "sh", ["-c", teardown], 60_000).catch(() => {});
}

/** A worktree's local dev stack, from `linctl dev status --json`. */
export type DevServer = { path: string; url: string; port: string; ready: boolean };

type LinctlWorkspace = { path: string; directClientUrl?: string | null; urls?: { client?: string }; health?: Record<string, string> };

/** Dev stacks running in any repo whose project sets `"linctl": true`. linctl's registry is machine-wide, so one call per repo covers its worktrees. */
export async function fetchDevServers(config: Config): Promise<DevServer[]> {
  const repos = [...new Set(config.projects.filter((p) => p.linctl).map((p) => expandHome(p.repo)))];
  const lists = await Promise.all(
    repos.map(async (repo) => {
      const r = await runInRepo(repo, "linctl", ["dev", "status", "--json"], 20_000).catch(() => null);
      if (!r) return [];
      try {
        const workspaces = (JSON.parse(r.stdout) as { workspaces?: LinctlWorkspace[] }).workspaces ?? [];
        return workspaces.flatMap((w): DevServer[] => {
          const url = w.directClientUrl ?? w.urls?.client;
          if (!url) return [];
          // `skipped` = a service this slot's command never starts; only `unreachable` means still booting or down.
          const ready = Object.values(w.health ?? {}).every((s) => s !== "unreachable");
          return [{ path: w.path, url, port: new URL(url).port, ready }];
        });
      } catch {
        return [];
      }
    }),
  );
  const byPath = new Map(lists.flat().map((s) => [s.path, s]));
  return [...byPath.values()];
}

/** The dev stack a pane works in: the deepest server path containing its cwd, so the main checkout doesn't claim its worktrees' panes. */
export function devServerFor(servers: DevServer[], cwd: string | undefined): DevServer | undefined {
  if (!cwd) return undefined;
  return servers
    .filter((s) => cwd === s.path || cwd.startsWith(s.path + "/"))
    .sort((a, b) => b.path.length - a.path.length)[0];
}
