import { captainPane } from "./captain.ts";
import { findBin } from "./config.ts";
import { isFinished, type Issue, linearReviewUrl } from "./linear.ts";
import * as rex from "./rex.ts";
import { markReviewOpened, readState } from "./state.ts";
import type { AgentInfo } from "./ui/theme.tsx";

/** Linear polls a PR can sit without a pane or unsynced before it's reported: either clears on its own at first (Rex still loading, Linear lagging). */
const MISSES_BEFORE_REPORT = 5;
const NO_PANE = "no agent pane";
const UNSYNCED = "Linear hasn't synced the PR";
/** "PR URL reason" → consecutive polls it was skipped for that reason. */
const misses = new Map<string, number>();
/** "PR URL reason" already reported, so each stuck skip is said once. */
const reported = new Set<string>();

/**
 * Opens Linear's review page in a terminal-browser split beside each launched agent whose issue has a new PR.
 * A PR counts once Linear has synced it (`linearReviewUrl` resolves); until then it's retried on the next poll.
 * While a captain is open it does nothing: the captain offers PRs in its own tab (reviews.ts).
 * Each PR opens once, recorded in state.json. With `zoom`, the split is maximized (Rex can't say which tab the app
 * shows, so it can't skip the one you're looking at). Returns the issue IDs it opened a
 * review for, and "ID (reason)" for each PR it newly gave up on or has skipped for MISSES_BEFORE_REPORT polls.
 */
export async function openNewReviews(agents: Map<string, AgentInfo>, issues: Issue[], tree: rex.RexSession[], zoom: boolean): Promise<{ opened: string[]; skipped: string[] }> {
  const bin = findBin("terminal-browser");
  if (!bin || captainPane(tree)?.running) return { opened: [], skipped: [] };
  const launches = readState().launches;
  const opened: string[] = [];
  const skipped: string[] = [];
  const skip = (id: string, pr: string, reason: string, now = false) => {
    const key = `${pr} ${reason}`;
    const n = (misses.get(key) ?? 0) + 1;
    misses.set(key, n);
    if ((now || n >= MISSES_BEFORE_REPORT) && !reported.has(key)) (reported.add(key), skipped.push(`${id} (${reason})`));
  };
  for (const issue of issues.flatMap((i) => [i, ...i.children])) {
    const pr = issue.prUrls[0];
    const launch = launches[issue.identifier];
    const agent = agents.get(issue.identifier);
    if (!pr || !launch || launch.closedAt || isFinished(issue.state.type) || launch.reviewsOpened?.includes(pr)) continue;
    if (!agent?.sessionId || !agent.block) {
      misses.delete(`${pr} ${UNSYNCED}`);
      skip(issue.identifier, pr, NO_PANE);
      continue;
    }
    misses.delete(`${pr} ${NO_PANE}`);
    const review = await linearReviewUrl(pr).catch(() => undefined);
    if (!review) {
      skip(issue.identifier, pr, UNSYNCED);
      continue;
    }
    misses.delete(`${pr} ${UNSYNCED}`);
    // Recorded first: a failed split isn't retried every poll.
    markReviewOpened(issue.identifier, [pr]);
    const { sessionId } = agent;
    let blockId: string;
    try {
      blockId = await rex.splitRun(sessionId, agent.block.blockId, rex.PR_PANE, rex.browserArgv(bin, review), false);
    } catch (e) {
      skip(issue.identifier, pr, `split failed: ${(e as Error).message.split("\n")[0]}`, true);
      continue;
    }
    // No client shows a background tab: size the pane so the review loads now instead of when the tab is opened.
    await rex.sizeLikeAlto(sessionId, blockId).catch(() => {});
    if (zoom) await rex.zoom(sessionId, blockId).catch(() => {});
    opened.push(issue.identifier);
  }
  return { opened, skipped };
}

/** Marks every launch's current PRs as opened, so turning the setting on only opens PRs that appear afterwards. */
export function seedOpenedReviews(issues: Issue[]) {
  for (const issue of issues.flatMap((i) => [i, ...i.children])) {
    if (issue.prUrls.length) markReviewOpened(issue.identifier, issue.prUrls);
  }
}
