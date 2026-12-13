import type { RexSession } from "./rex.ts";
import { readState } from "./state.ts";
import type { AgentInfo } from "./ui/theme.tsx";

/** Finds the pane running each issue's agent: by the launch record, or by a block labeled with the issue ID. */
export function agentsByIssue(tree: RexSession[]): Map<string, AgentInfo> {
  const launches = readState().launches;
  const byBlock = new Map(Object.values(launches).map((l) => [l.blockId, l.issue]));
  const map = new Map<string, AgentInfo>();
  for (const s of tree)
    for (const w of s.windows)
      for (const b of w.blocks) {
        const issue = byBlock.get(b.blockId) ?? (/^[A-Z]+-\d+$/.test(b.label) ? b.label : undefined);
        if (issue) map.set(issue, { block: b, sessionId: s.sessionId, windowId: w.windowId });
      }
  return map;
}
