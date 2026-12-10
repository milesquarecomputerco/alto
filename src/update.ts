import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./config.ts";

/**
 * New-version notice. Launch reads the cached `latest` from npm and never waits on the network; the cache is
 * refreshed in the background at most once a day. Offline or a registry error: silent, and the cache stays as it was.
 */

const PKG = "@milesquarecomputerco/alto";
export const UPGRADE_CMD = `npm i -g ${PKG}@latest`;
/** A clone runs src/*.ts through tsx; npm can't upgrade it, so there's no `U` there (git pull instead). */
export const fromSource = /\.tsx?$/.test(new URL(import.meta.url).pathname);
const CACHE = join(STATE_DIR, "update-check.json");
const DAY_MS = 24 * 60 * 60_000;

type Cache = { checkedAt: number; latest: string };

/** src/cli.tsx, src/update.ts and the bundled dist/cli.js all sit one level below package.json. */
export const currentVersion = (): string => JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

// The update-notifier convention for turning these checks off (CI, scripts).
const disabled = () => !!process.env.NO_UPDATE_NOTIFIER;

function readCache(): Cache | undefined {
  try {
    return JSON.parse(readFileSync(CACHE, "utf8"));
  } catch {
    return undefined;
  }
}

/** Refetch `latest` when the cache is over a day old (or `force`). Resolves to the cached or fetched version, never rejects. */
export async function refreshLatest(force = false): Promise<string | undefined> {
  const cache = readCache();
  if (disabled() || (!force && cache && Date.now() - cache.checkedAt < DAY_MS)) return cache?.latest;
  try {
    const res = await fetch(`https://registry.npmjs.org/${PKG}/latest`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return cache?.latest;
    const { version } = (await res.json()) as { version?: unknown };
    if (typeof version !== "string") return cache?.latest;
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(CACHE, JSON.stringify({ checkedAt: Date.now(), latest: version } satisfies Cache));
    return version;
  } catch {
    return cache?.latest;
  }
}

/** 1.2.3 → [1, 2, 3]; a prerelease suffix is ignored. */
const parts = (v: string) => v.split("-")[0]!.split(".").map((n) => Number(n) || 0);
const newer = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

/** The one-line notice when `latest` (default: the cached one) is newer than the running version, else undefined. */
export function updateNotice(latest = disabled() ? undefined : readCache()?.latest): string | undefined {
  if (!latest || !newer(latest, currentVersion())) return undefined;
  return `alto ${latest} is out: ${UPGRADE_CMD}`;
}
