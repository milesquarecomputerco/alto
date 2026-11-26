import type { Config } from "./config.ts";
import type { PR } from "./github.ts";
import { fixConflictsPrompt, launch, resume } from "./launch.ts";
import { isFinished, type Issue } from "./linear.ts";
import { isClaude } from "./names.ts";
import * as rex from "./rex.ts";
import { clearConflictFixes, conflictFixes, markConflictFix } from "./state.ts";
import type { AgentInfo } from "./ui/theme.tsx";

/** `prs`: the issue's conflicting PR URLs, all marked once the fix is sent. */
export type ConflictFix = { issue: Issue; prs: string[]; agent?: AgentInfo };

/**
 * My open PRs with merge conflicts whose agent alto hasn't sent to fix them yet, paired with their issue (and its agent, if open).
 * Each conflict is sent once: the mark clears when GitHub reads the PR as mergeable again (not UNKNOWN, which it shows
 * while recomputing), so a later conflict on the same PR is sent anew.
 *
 * Skipped: PRs whose issue isn't in the list (other projects, not mine), paused or finished issues, panes not running
 * Claude, and agents waiting on you (typing Enter would answer their prompt; retried on the next poll).
 */
export function pendingConflicts(prs: PR[], issues: Issue[], agents: Map<string, AgentInfo>, paused: Set<string>): ConflictFix[] {
  clearConflictFixes(prs.filter((p) => p.mergeable === "MERGEABLE").map((p) => p.url));
  const sent = conflictFixes();
  const byId = new Map(issues.flatMap((i) => [i, ...i.children]).map((i) => [i.identifier, i]));
  // One message per issue: the prompt merges the base into its branch, which covers every PR on it.
  const out = new Map<string, ConflictFix>();
  for (const pr of prs) {
    const issue = pr.issue ? byId.get(pr.issue) : undefined;
    if (!pr.conflicts || sent[pr.url] || !issue) continue;
    if (paused.has(issue.identifier) || isFinished(issue.state.type)) continue;
    const agent = agents.get(issue.identifier);
    if (agent?.block && (!isClaude(agent.block) || agent.block.status?.state === "blocked")) continue;
    const fix = out.get(issue.identifier);
    if (fix) fix.prs.push(pr.url);
    else out.set(issue.identifier, { issue, prs: [pr.url], agent: agent?.sessionId && agent.block ? agent : undefined });
  }
  return [...out.values()];
}

/**
 * Has the issue's agent merge the default branch in and resolve conflicts: typed into its open Claude pane (queued if
 * it's mid-task), else in a new tab, resuming its old conversation when `resumeIt`. `focus` brings the agent forward.
 * Returns a warning when it launched but couldn't focus.
 */
export async function sendConflictFix(issue: Issue, config: Config, agent: AgentInfo | undefined, focus: boolean, resumeIt: boolean): Promise<string | undefined> {
  const task = await fixConflictsPrompt(issue, config);
  if (agent?.sessionId && agent.block) {
    await rex.runInBlock(agent.sessionId, agent.block.blockId, task);
    if (focus) await rex.jumpTo(agent.sessionId, agent.windowId, agent.block.blockId);
    return;
  }
  return (resumeIt ? await resume(issue, config, "tab", focus, task) : await launch(issue, config, "tab", focus, task)).warning;
}

/** Sends each pending fix in the background and marks its PRs. Returns the issue IDs sent, and "ID (error)" for failures (retried next poll). */
export async function runConflictFixes(fixes: ConflictFix[], config: Config): Promise<{ sent: string[]; failed: string[] }> {
  const sent: string[] = [];
  const failed: string[] = [];
  for (const { issue, prs, agent } of fixes) {
    try {
      await sendConflictFix(issue, config, agent, false, false);
      for (const pr of prs) markConflictFix(pr);
      sent.push(issue.identifier);
    } catch (e) {
      failed.push(`${issue.identifier} (${(e as Error).message.split("\n")[0]})`);
    }
  }
  return { sent, failed };
}
