import { join } from "node:path";
import type { Config } from "./config.ts";
import { teardownWorktree } from "./devservers.ts";
import { fetchStateTypes, isFinished, type Issue, openIds } from "./linear.ts";
import * as rex from "./rex.ts";
import { clearKeepOpen, markClosed, readState } from "./state.ts";
import type { AgentInfo } from "./ui/theme.tsx";

/**
 * Closes agent panes whose issue is Done or Canceled. Returns the issue IDs it closed.
 *
 * Only agents whose issue dropped out of the active list are looked up, so this costs nothing while
 * every agent's issue is still open. Agents still working or waiting on you are left alone until they settle, and
 * agents opened on an already finished issue stay open until it reopens and finishes again.
 */
export async function closeFinishedAgents(config: Config, agents: Map<string, AgentInfo>, tree: rex.RexSession[], active: Issue[]): Promise<string[]> {
  const activeIds = openIds(active);
  clearKeepOpen([...agents.keys()].filter((id) => activeIds.has(id)));
  return closeIfFinished(config, agents, tree, [...agents.keys()].filter((id) => !activeIds.has(id)));
}

/**
 * The fast check between full polls: looks up every open agent's issue, so a merge (from Linear, GitHub or
 * cmd+shift+m) closes its agent in seconds rather than on the next 60s list fetch.
 */
export const closeFinishedNow = (config: Config, agents: Map<string, AgentInfo>, tree: rex.RexSession[]) =>
  closeIfFinished(config, agents, tree, [...agents.keys()]);

async function closeIfFinished(config: Config, agents: Map<string, AgentInfo>, tree: rex.RexSession[], ids: string[]): Promise<string[]> {
  const launches = readState().launches;
  const candidates = ids.filter((id) => !launches[id]?.keepOpen);
  if (!candidates.length) return [];

  const states = await fetchStateTypes(candidates);
  const closed: string[] = [];
  for (const id of candidates) {
    const state = states.get(id);
    const agent = agents.get(id);
    const block = agent?.block;
    if (!state || !isFinished(state) || !agent?.sessionId || !block) continue;
    if (block.status?.state === "working" || block.status?.state === "blocked") continue;
    if (block.blockId === rex.currentBlock()) continue;

    await closeAgentPane(agent, tree);
    markClosed(id);
    // Stop the worktree's dev servers now rather than at cleanup, which waits for the work to merge. Not awaited: it can take 30s.
    // In a folder of repos, that's each repo's worktree the agent made.
    const l = readState().launches[id];
    for (const path of [l?.worktree, ...(l?.repos ?? []).map((r) => join(r, ".claude", "worktrees", id.toLowerCase()))]) void teardownWorktree(config, path);
    closed.push(id);
  }
  return closed;
}

/**
 * Closes an agent's pane and the PR panes beside it. Closes the whole tab when nothing else is in it (and its session
 * when that was the last tab); otherwise just those panes, keeping neighbors (e.g. a dev server).
 */
export async function closeAgentPane(agent: AgentInfo, tree: rex.RexSession[]) {
  const { sessionId, block } = agent;
  if (!sessionId || !block) return;
  const window = tree.find((s) => s.sessionId === sessionId)?.windows.find((w) => w.windowId === agent.windowId);
  const prs = window?.blocks.filter((b) => b.label === rex.PR_PANE && b.blockId !== block.blockId && b.blockId !== rex.currentBlock()) ?? [];
  if (window && window.blocks.length === 1 + prs.length) return rex.closeWindowAndEmptySession(sessionId, window.windowId);
  for (const b of [block, ...prs]) await rex.closeBlock(sessionId, b.blockId);
}
