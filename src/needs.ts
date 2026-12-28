import { readFileSync, statSync } from "node:fs";
import { agentsByIssue } from "./agents.ts";
import type { Config } from "./config.ts";
import { fetchPRs } from "./github.ts";
import { fetchIssue, isFinished } from "./linear.ts";
import { isClaude } from "./names.ts";
import { pendingQuestions } from "./questions.ts";
import { checksFailed, CONFLICTS, notReady } from "./reviews.ts";
import * as rex from "./rex.ts";
import { markNeedsReported, pausedIssues, readState, takeCaptainMerged } from "./state.ts";
import { transcriptOf, transcriptTurns, type Turn } from "./transcript.ts";

/**
 * Agents that can't go on without you, for the captain: the ones neither `alto questions` (multiple-choice questions) nor
 * `alto reviews` (PRs ready to review) brings up.
 */
export type Need = {
  issue: string;
  title?: string;
  /**
   * prompt: a permission or other prompt is open in its tab. error: Claude hit one. pr: it stopped, and its PR's checks
   * fail or it has conflicts. stopped: it ended its turn with no PR out for review, so on a question or finished.
   */
  kind: "prompt" | "error" | "pr" | "stopped";
  problems?: string[];
  /** The PR */
  url?: string;
  /** The end of its last message; for a prompt, its last message or tool call */
  last?: string;
  /** Changes when the agent has taken another turn or its PR has changed, so it's reported again */
  key: string;
};

const POLL_MS = 15_000;
/** GitHub search allows about 30 calls a minute, shared with the TUI and `alto reviews --wait`. */
const PRS_MS = 60_000;
/** How far back a merged PR still counts as the end of its agent's work. */
const MERGED_LOOKBACK_MS = 90 * 86_400_000;
/** How long each kind has to last before --wait reports it: you may be answering in the tab, or the agent may carry on by itself. */
const SETTLE_MS: Record<Need["kind"], number> = { prompt: 15_000, error: 15_000, stopped: 30_000, pr: 60_000 };
/** Longer for conflicts alto sends the agent to fix (autoFixConflicts). */
const AUTOFIX_MS = 5 * 60_000;
const LAST_CHARS = 2_000;

type PRs = Awaited<ReturnType<typeof fetchPRs>>;

/** Transcripts run to many MB, so each is parsed again only once it has changed. */
const parsed = new Map<string, { mtimeMs: number; turn?: Turn }>();

/** The last turn of an issue's conversation. */
function lastTurn(issue: string): Turn | undefined {
  const launch = readState().launches[issue];
  const file = launch && transcriptOf(launch)?.file;
  const mtimeMs = file && statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (!file || !mtimeMs) return undefined;
  const hit = parsed.get(file);
  if (hit?.mtimeMs === mtimeMs) return hit.turn;
  const turn = transcriptTurns(readFileSync(file, "utf8")).at(-1);
  parsed.set(file, { mtimeMs, turn });
  return turn;
}

const ending = (text?: string) => (text && text.length > LAST_CHARS ? `…${text.slice(-LAST_CHARS)}` : text);

/** What a stopped agent needs. Nothing when `alto reviews` has its PR, checks are still running, or its PR was merged since. */
function stoppedNeed(issue: string, idle: boolean, at: string, prs: PRs, turn?: Turn): Need | undefined {
  const open = prs.open.filter((p) => p.issue === issue);
  const last = turn?.role === "assistant" ? ending(turn.text) : undefined;
  const broken = open.find((p) => checksFailed(p) || p.conflicts);
  if (broken) {
    const problems = notReady(broken);
    return { issue, kind: "pr", problems, url: broken.url, last, key: `pr ${broken.head}${checksFailed(broken) ? " checks" : ""}${broken.conflicts ? " conflicts" : ""} ${at}` };
  }
  if (open.some((p) => !p.isDraft)) return undefined;
  // Idle without a reply: just started, or you interrupted it.
  if (idle && !last) return undefined;
  if (turn && prs.merged.some((p) => p.issue === issue && p.mergedAt! > turn.at)) return undefined;
  return { issue, kind: "stopped", problems: open.length ? ["its PR is a draft"] : undefined, url: open[0]?.url, last, key: `stopped ${at}` };
}

/** Every agent's need, without titles. `prsFailed`: GitHub couldn't be read, so stopped agents are left out. */
async function scan(readPRs: () => Promise<PRs>): Promise<{ needs: Need[]; working: string[]; prsFailed: boolean }> {
  const agents = agentsByIssue(await rex.snapshot());
  const asked = new Set(pendingQuestions().map((q) => q.issue));
  const paused = pausedIssues();
  const needs: Need[] = [];
  const working: string[] = [];
  let prs: Promise<PRs | undefined> | undefined;
  let prsFailed = false;
  for (const [issue, { block }] of agents) {
    const status = block?.status;
    if (!isClaude(block) || !status || asked.has(issue) || paused.has(issue)) continue;
    if (status.state === "working") {
      working.push(issue);
      continue;
    }
    const turn = lastTurn(issue);
    const at = turn?.at || status.updatedAt;
    if (status.state === "blocked" || status.state === "error") {
      const kind = status.state === "blocked" ? "prompt" : "error";
      needs.push({ issue, kind, last: turn?.role === "user" ? undefined : ending(turn?.text), key: `${kind} ${at}` });
      continue;
    }
    const read = await (prs ??= readPRs().catch(() => undefined));
    if (!read) prsFailed = true;
    const need = read && stoppedNeed(issue, status.state === "idle", at, read, turn);
    if (need) needs.push(need);
  }
  return { needs, working, prsFailed };
}

/** Adds each issue's title, and drops finished issues, unless the agent was opened on one that already was. */
async function withTitles(needs: Need[]): Promise<Need[]> {
  const launches = readState().launches;
  const all = await Promise.all(
    needs.map(async (n) => {
      const issue = await fetchIssue(n.issue).catch(() => undefined);
      if (issue && isFinished(issue.state.type) && !launches[n.issue]?.keepOpen) return [];
      return [{ ...n, title: issue?.title }];
    }),
  );
  return all.flat();
}

const readPRs = (config: Config) => fetchPRs(config, new Date(Date.now() - MERGED_LOOKBACK_MS));

export async function currentNeeds(config: Config) {
  const found = await scan(() => readPRs(config));
  return { ...found, needs: await withTitles(found.needs) };
}

/** Resolves once there's a need that hasn't been reported, or a merge beside the captain left no PR to review. */
export async function waitForNeed(config: Config): Promise<Awaited<ReturnType<typeof currentNeeds>> & { merged?: string }> {
  /** Need → when this wait first saw it */
  const seen = new Map<string, number>();
  let cached: { at: number; prs: PRs } | undefined;
  const recentPRs = async () => {
    if (!cached || Date.now() - cached.at > PRS_MS) cached = { at: Date.now(), prs: await readPRs(config) };
    return cached.prs;
  };
  const id = (n: Need) => `${n.issue} ${n.key}`;
  const settleMs = (n: Need) => (config.autoFixConflicts && n.problems?.includes(CONFLICTS) ? AUTOFIX_MS : SETTLE_MS[n.kind]);
  for (;;) {
    // A failed poll (offline, asleep, Rex restarting) is retried.
    const found = await scan(recentPRs).catch(() => undefined);
    if (found) {
      const reported = readState().needsReported ?? {};
      const now = Date.now();
      const current = new Set(found.needs.map(id));
      for (const k of seen.keys()) if (!current.has(k)) seen.delete(k);
      for (const n of found.needs) if (!seen.has(id(n))) seen.set(id(n), now);
      const fresh = found.needs.filter((n) => reported[n.issue] !== n.key && now - seen.get(id(n))! >= settleMs(n));
      const needs = await withTitles(fresh);
      // Finished ones too, so they aren't looked up on every poll.
      markNeedsReported(fresh);
      const merged = takeCaptainMerged();
      if (needs.length || merged) return { ...found, needs, merged };
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
