import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { STATE_DIR } from "./config.ts";

/**
 * Claude Code usage from its transcripts (~/.claude/projects/**\/*.jsonl), bucketed by local day, folder and branch.
 * Raw facts only: mapping folders to projects and branches to issues is the caller's job.
 */

export type Tokens = { input: number; cacheWrite: number; cacheRead: number; output: number };
export type UsageBucket = Tokens & {
  /** YYYY-MM-DD, local */
  day: string;
  cwd: string;
  branch: string;
  /** Time between consecutive transcript events, gaps over IDLE_MS dropped. Parallel sessions add up. */
  activeMs: number;
  requests: number;
};

const ROOT = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
const CACHE = join(STATE_DIR, "usage-cache.json");
const CACHE_VERSION = 1;
/** A longer pause means nobody (human or agent) was working. */
const IDLE_MS = 5 * 60_000;

type FileEntry = { size: number; mtimeMs: number; buckets: UsageBucket[] };
type Cache = { version: number; files: Record<string, FileEntry> };

const localDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA");
/**
 * Cache reads bill at a tenth of input. Every request re-reads the whole cached context, so a raw sum is mostly
 * cache reads (90M+ for one long session); weighting them keeps the total close to what was paid for.
 */
export const CACHE_READ_WEIGHT = 0.1;
export const totalTokens = (t: Tokens) => Math.round(t.input + t.cacheWrite + t.cacheRead * CACHE_READ_WEIGHT + t.output);

function listTranscripts(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listTranscripts(p, out);
    else if (e.name.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

type Record_ = {
  type?: string;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  requestId?: string;
  message?: { usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number } };
};

async function scanFile(path: string): Promise<UsageBucket[]> {
  // Subagents run inside their parent's session: count their tokens, not their (overlapping) time.
  const countTime = !path.includes("/subagents/");
  const buckets = new Map<string, UsageBucket>();
  const seen = new Set<string>();
  let prevMs = 0;
  const bucket = (ms: number, cwd: string, branch: string) => {
    const day = localDay(ms);
    const key = `${day}\t${cwd}\t${branch}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { day, cwd, branch, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, activeMs: 0, requests: 0 }));
    return b;
  };
  for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    let r: Record_;
    try {
      r = JSON.parse(line);
    } catch {
      continue; // truncated writes happen
    }
    if (!r.timestamp || !r.cwd) continue;
    const ms = Date.parse(r.timestamp);
    if (Number.isNaN(ms)) continue;
    const b = bucket(ms, r.cwd, r.gitBranch ?? "");
    if (countTime && prevMs && ms > prevMs && ms - prevMs <= IDLE_MS) b.activeMs += ms - prevMs;
    if (ms > prevMs) prevMs = ms;
    // One response is written as a record per content block, each repeating the same usage.
    const u = r.type === "assistant" ? r.message?.usage : undefined;
    if (!u || (r.requestId && seen.has(r.requestId))) continue;
    if (r.requestId) seen.add(r.requestId);
    b.input += u.input_tokens ?? 0;
    b.cacheWrite += u.cache_creation_input_tokens ?? 0;
    b.cacheRead += u.cache_read_input_tokens ?? 0;
    b.output += u.output_tokens ?? 0;
    b.requests++;
  }
  return [...buckets.values()].filter((b) => b.requests || b.activeMs);
}

function readCache(): Cache {
  try {
    const c = JSON.parse(readFileSync(CACHE, "utf8")) as Cache;
    if (c.version === CACHE_VERSION) return c;
  } catch {}
  return { version: CACHE_VERSION, files: {} };
}

/**
 * Usage buckets for days on or after `since`. Transcripts unchanged since the last scan come from the cache,
 * so after the first run only live sessions are re-read.
 */
export async function scanUsage(since: Date): Promise<UsageBucket[]> {
  const cache = readCache();
  const next: Cache = { version: CACHE_VERSION, files: {} };
  const sinceDay = localDay(since.getTime());
  const out: UsageBucket[] = [];
  for (const path of listTranscripts(ROOT)) {
    const st = statSync(path, { throwIfNoEntry: false });
    if (!st || st.mtimeMs < since.getTime()) continue; // nothing written in range
    const hit = cache.files[path];
    const entry =
      hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs ? hit : { size: st.size, mtimeMs: st.mtimeMs, buckets: await scanFile(path) };
    next.files[path] = entry;
    out.push(...entry.buckets.filter((b) => b.day >= sinceDay));
  }
  // Keep every other cached file: older ones so a wider range doesn't rescan them, and deleted ones
  // (Claude prunes transcripts after cleanupPeriodDays) so history outlives the transcripts.
  for (const [path, entry] of Object.entries(cache.files)) {
    if (next.files[path]) continue;
    next.files[path] = entry;
    if (!existsSync(path)) out.push(...entry.buckets.filter((b) => b.day >= sinceDay));
  }
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(CACHE, JSON.stringify(next));
  return out;
}
