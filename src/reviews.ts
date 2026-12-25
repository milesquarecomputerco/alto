import { captainPane } from "./captain.ts";
import { agentsByIssue } from "./agents.ts";
import { type Config, findBin } from "./config.ts";
import { fetchPRs, type PR } from "./github.ts";
import { linearReviewUrl } from "./linear.ts";
import { isClaude } from "./names.ts";
import * as rex from "./rex.ts";
import { markReviewOpened, markReviewsOffered, readState } from "./state.ts";
import type { AgentInfo } from "./ui/theme.tsx";

/** PRs the captain offers to open, and the split it opens them in: one at a time, beside its chat. */

/** Label of that split. Rex's cmd+shift+o (alto.lua) reads the issue ID from it. */
const REVIEW_PANE = "PR · ";

/** GitHub takes a moment to register a new commit's checks; until then the PR looks like it has none. */
const CHECKS_GRACE_MS = 2 * 60_000;
const POLL_MS = 60_000;

const openPRs = async (config: Config) => (await fetchPRs(config, new Date())).open;

/** Why a PR isn't ready to review; empty when it is. A PR in a repo without checks counts as passing. */
export function notReady(pr: PR, now = Date.now()): string[] {
  const committed = Math.max(Date.parse(pr.createdAt), Date.parse(pr.headAt) || 0);
  const checksPass = pr.checks === "SUCCESS" || (pr.checks === null && now - committed > CHECKS_GRACE_MS);
  const failed = pr.checks === "FAILURE" || pr.checks === "ERROR";
  return [
    pr.isDraft && "it's a draft",
    !checksPass && (failed ? "checks are failing" : "checks haven't finished"),
    pr.conflicts ? "it has merge conflicts" : pr.mergeable !== "MERGEABLE" && "GitHub is still checking for conflicts",
  ].filter((r) => r !== false);
}

/** The agent can take a change request: running Claude, not mid-task and not waiting on a prompt. */
const isSettled = (a?: AgentInfo) => isClaude(a?.block) && a?.block?.status?.state !== "working" && a?.block?.status?.state !== "blocked";

/** Open agents' PRs that pass checks, have no conflicts and whose agent has stopped, oldest first. */
export async function readyReviews(config: Config): Promise<PR[]> {
  const [prs, tree] = await Promise.all([openPRs(config), rex.snapshot()]);
  const agents = agentsByIssue(tree);
  return prs.filter((p) => p.issue && isSettled(agents.get(p.issue)) && !notReady(p).length).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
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
  for (const b of captain.window.blocks) if (b.label.startsWith(REVIEW_PANE)) await rex.closeBlock(captain.sessionId, b.blockId);
  const blockId = await rex.splitRun(captain.sessionId, captain.block.blockId, REVIEW_PANE + issue, rex.browserArgv(bin, review ?? pr.url), false);
  // Seen here, so autoOpenReview doesn't open it again beside the agent once the captain closes.
  markReviewOpened(issue, [pr.url]);
  if (!notReady(pr).length) markReviewsOffered([pr]);
  return { pr, blockId, onGitHub: !review, others: mine.length - 1 };
}
