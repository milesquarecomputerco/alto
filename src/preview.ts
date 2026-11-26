import { execa } from "execa";
import type { Config } from "./config.ts";
import { devServerFor, fetchDevServers } from "./devservers.ts";

type PortlessRoute = { hostname: string; url: string; pid: number; registeredAt?: number };

const inside = (dir: string, root: string) => dir === root || dir.startsWith(root + "/");

/**
 * The portless route served from a worktree. Routes record the `portless run` process but not its folder,
 * so match on that process's cwd: it works whatever hostname the worktree got.
 */
async function portlessUrl(worktree: string): Promise<string | undefined> {
  const r = await execa("portless", ["list", "--json"], { reject: false, timeout: 10_000 });
  if (r.exitCode !== 0) return undefined;
  let routes: PortlessRoute[];
  try {
    routes = (JSON.parse(r.stdout) as { routes?: PortlessRoute[] }).routes ?? [];
  } catch {
    return undefined;
  }
  const pids = [...new Set(routes.filter((x) => x.pid > 0).map((x) => x.pid))];
  if (!pids.length) return undefined;
  // -Fpn: one `p<pid>` line, then its `n<cwd>` line.
  const lsof = await execa("lsof", ["-a", "-p", pids.join(","), "-d", "cwd", "-Fpn"], { reject: false, timeout: 10_000 });
  const cwds = new Map<number, string>();
  let pid = 0;
  for (const line of lsof.stdout.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n")) cwds.set(pid, line.slice(1));
  }
  return routes
    .filter((x) => inside(cwds.get(x.pid) ?? "", worktree))
    .sort((a, b) => (a.registeredAt ?? 0) - (b.registeredAt ?? 0))[0]?.url;
}

/** A worktree's running preview: its linctl dev stack, else its portless route. */
export async function previewUrl(config: Config, worktree: string): Promise<string | undefined> {
  const dev = devServerFor(await fetchDevServers(config), worktree);
  return dev?.url ?? (await portlessUrl(worktree));
}
