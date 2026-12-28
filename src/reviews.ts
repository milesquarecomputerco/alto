import { captainPane } from "./captain.ts";
import { agentsByIssue } from "./agents.ts";
import { type Config, findBin } from "./config.ts";
import { fetchPRs, isOpen, mergePR, type PR } from "./github.ts";
import { linearReviewUrl } from "./linear.ts";
import { isClaude } from "./names.ts";
import * as rex from "./rex.ts";
import { markReviewOpened, markReviewsOffered, readState, setCaptainMerged, setCaptainReview } from "./state.ts";
import type { AgentInfo } from "./ui/theme.tsx";

/** PRs the captain offers to open, and the split it opens them in: one at a time, beside its chat. */

/** Label of that split. Rex's cmd+shift+o (alto.lua) reads the issue ID from it. */
const REVIEW_PANE = "PR · ";

export const CONFLICTS = "it has merge conflicts";

/** The checks finished and failed. */
export const checksFailed = (pr: PR) => pr.checks === "FAILURE" || pr.checks === "ERROR";

/** GitHub takes a moment to register a new commit's checks; until then the PR looks like it has none. */
const CHECKS_GRACE_MS = 2 * 60_000;
const POLL_MS = 60_000;
/** After a merge moves the base branch, how long GitHub gets to recheck the other PRs for conflicts. */
const RECHECK_MS = 30_000;
const RECHECK_POLL_MS = 3_000;

const openPRs = async (config: Config) => (await fetchPRs(config, new Date())).open;

/** Why a PR isn't ready to review; empty when it is. A PR in a repo without checks counts as passing. */
export function notReady(pr: PR, now = Date.now()): string[] {
  const committed = Math.max(Date.parse(pr.createdAt), Date.parse(pr.headAt) || 0);
  const checksPass = pr.checks === "SUCCESS" || (pr.checks === null && now - committed > CHECKS_GRACE_MS);
  return [
    pr.isDraft && "it's a draft",
    !checksPass && (checksFailed(pr) ? "checks are failing" : "checks haven't finished"),
    pr.conflicts ? CONFLICTS : pr.mergeable !== "MERGEABLE" && "GitHub is still checking for conflicts",
  ].filter((r) => r !== false);
}

/** The agent can take a change request: running Claude, not mid-task and not waiting on a prompt. */
const isSettled = (a?: AgentInfo) => isClaude(a?.block) && a?.block?.status?.state !== "working" && a?.block?.status?.state !== "blocked";

/** Open agents' PRs that pass checks, have no conflicts and whose agent has stopped, oldest first. */
export const readyReviews = (config: Config) => settledPRs(config, (p) => !notReady(p).length);

/** Open agents' PRs that pass `test` and whose agent has stopped, oldest first. */
async function settledPRs(config: Config, test: (pr: PR) => boolean): Promise<PR[]> {
  const [prs, tree] = await Promise.all([openPRs(config), rex.snapshot()]);
  const agents = agentsByIssue(tree);
  return prs.filter((p) => p.issue && isSettled(agents.get(p.issue)) && test(p)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Resolves once a PR is ready that no earlier wait reported at its current commit, so one the agent has updated comes up again. */
export async function waitForReview(config: Config): Promise<PR[]> {
  for (;;) {
    // A failed poll (offline, asleep) is retried.
    const ready = await readyReviews(config).catch(() => []);
    const offered = readState().reviewsOffered ?? {};
    const fresh = ready.filter((p) => offered[p.url] !== p.head);
    if (fresh.length) {
      markReviewsOffered(fresh);
      return fresh;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/**
 * Opens an issue's PR in a split beside the captain's chat, in place of the review already there, and leaves the focus
 * on the chat. Linear's review page, or GitHub until Linear has synced the PR. `url` picks one of several PRs; else the newest.
 */
export async function openReview(config: Config, issue: string, url?: string): Promise<{ pr: PR; blockId: string; onGitHub: boolean; others: number }> {
  const bin = findBin("terminal-browser");
  if (!bin) throw new Error("terminal-browser isn't installed (brew install terminal-browser)");
  const mine = (await openPRs(config)).filter((p) => p.issue === issue).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const pr = url ? mine.find((p) => p.url === url) : mine[0];
  if (!pr) throw new Error(url ? `${url} isn't an open PR of ${issue}` : `${issue} has no open PR`);
  const review = await linearReviewUrl(pr.url).catch(() => undefined);

  const captain = captainPane(await rex.snapshot());
  if (!captain?.running) throw new Error("The captain isn't open; start it with `alto captain`");
  await closeReviews(captain);
  const blockId = await rex.splitRun(captain.sessionId, captain.block.blockId, REVIEW_PANE + issue, rex.browserArgv(bin, review ?? pr.url), false);
  setCaptainReview({ url: pr.url, issue, blockId });
  // Seen here, so autoOpenReview doesn't open it again beside the agent once the captain closes.
  markReviewOpened(issue, [pr.url]);
  if (!notReady(pr).length) markReviewsOffered([pr]);
  return { pr, blockId, onGitHub: !review, others: mine.length - 1 };
}

async function closeReviews(captain: NonNullable<ReturnType<typeof captainPane>>) {
  for (const b of captain.window.blocks) if (b.label.startsWith(REVIEW_PANE)) await rex.closeBlock(captain.sessionId, b.blockId);
}

/** The PR open beside the captain's chat now, if any. */
export async function currentReview() {
  const review = readState().captainReview;
  const captain = review && captainPane(await rex.snapshot());
  return captain?.window.blocks.some((b) => b.blockId === review!.blockId) ? review : undefined;
}

/** The oldest ready PR other than `merged`. Waits while an older one is being rechecked for conflicts. */
async function nextReview(config: Config, merged: string): Promise<PR | undefined> {
  const deadline = Date.now() + RECHECK_MS;
  const gone = new Set([merged]);
  const readyOnceChecked = (p: PR) => !gone.has(p.url) && !notReady(p.mergeable === "UNKNOWN" ? { ...p, mergeable: "MERGEABLE" } : p).length;
  for (;;) {
    const prs = await settledPRs(config, readyOnceChecked);
    const next = Date.now() > deadline ? prs.find((p) => p.mergeable === "MERGEABLE") : prs[0];
    if (!next) return undefined;
    if (!(await isOpen(next.url))) {
      gone.add(next.url);
      continue;
    }
    if (next.mergeable === "MERGEABLE") return next;
    await new Promise((r) => setTimeout(r, RECHECK_POLL_MS));
  }
}

/**
 * Merges the PR open beside the captain once `confirm` says yes, then opens the next ready one in its place, or closes
 * the split when there's none. Returns false when it wasn't merged. For cmd+shift+m (alto.lua) only: the captain can't run it.
 */
export async function mergeReview(config: Config, confirm: (question: string) => Promise<boolean>, say: (line: string) => void): Promise<boolean> {
  const review = await currentReview();
  if (!review) throw new Error("No PR is open beside the captain. Have it open one, then try again");
  const pr = (await openPRs(config)).find((p) => p.url === review.url);
  if (!pr) throw new Error(`${review.issue}'s PR isn't open: ${review.url}`);
  say(`${review.issue} · #${pr.number} ${pr.title}\n${pr.url}\n`);
  if (pr.conflicts) throw new Error("It has merge conflicts. Have its agent fix them first");
  const problems = notReady(pr);
  if (problems.length) say(`Not ready: ${problems.join(", ")}.\n`);
  if (!(await confirm(`Merge ${review.issue}'s PR #${pr.number}?`))) {
    say("Not merged.");
    return false;
  }
  const warning = await mergePR(pr.url);
  // mergePR's only warning after a merge is a branch it couldn't delete ("Merged #12; couldn't delete …").
  if (warning && !warning.startsWith("Merged #")) throw new Error(warning);
  say(`${warning ?? `Merged #${pr.number}`}. Looking for the next ready PR…`);

  const next = await nextReview(config, pr.url);
  // The captain can have opened another PR, or you closed the split, in the meantime.
  if ((await currentReview())?.blockId !== review.blockId) return true;
  if (next) {
    await openReview(config, next.issue!, next.url);
    say(`Opened ${next.issue}'s PR #${next.number}: ${next.title}`);
  } else {
    const captain = captainPane(await rex.snapshot());
    if (captain) await closeReviews(captain);
    setCaptainMerged(review.issue);
    say("No other PRs are ready.");
  }
  return true;
}
