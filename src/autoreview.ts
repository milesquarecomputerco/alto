import { findBin } from "./config.ts";
import { isFinished, type Issue, linearReviewUrl } from "./linear.ts";
import * as rex from "./rex.ts";
import { markReviewOpened, readState } from "./state.ts";
import type { AgentInfo } from "./ui/theme.tsx";

/**
 * Opens Linear's review page in a terminal-browser split beside each launched agent whose issue has a new PR.
 * A PR counts once Linear has synced it (`linearReviewUrl` resolves); until then it's retried on the next poll.
 * Each PR opens once, recorded in state.json. Returns the issue IDs it opened a review for.
 */
export async function openNewReviews(agents: Map<string, AgentInfo>, issues: Issue[]): Promise<string[]> {
  const bin = findBin("terminal-browser");
  if (!bin) return [];
  const launches = readState().launches;
  const opened: string[] = [];
  for (const issue of issues.flatMap((i) => [i, ...i.children])) {
    const pr = issue.prUrls[0];
    const launch = launches[issue.identifier];
    const agent = agents.get(issue.identifier);
    if (!pr || !launch || launch.closedAt || isFinished(issue.state.type) || launch.reviewsOpened?.includes(pr)) continue;
    if (!agent?.sessionId || !agent.block) continue;
    const review = await linearReviewUrl(pr).catch(() => undefined);
    if (!review) continue;
    // Recorded first: a failed split isn't retried every poll.
    markReviewOpened(issue.identifier, [pr]);
    await rex.splitRun(agent.sessionId, agent.block.blockId, rex.PR_PANE, rex.browserArgv(bin, review), false).catch(() => {});
    opened.push(issue.identifier);
  }
  return opened;
}

/** Marks every launch's current PRs as opened, so turning the setting on only opens PRs that appear afterwards. */
export function seedOpenedReviews(issues: Issue[]) {
  for (const issue of issues.flatMap((i) => [i, ...i.children])) {
    if (issue.prUrls.length) markReviewOpened(issue.identifier, issue.prUrls);
  }
}
