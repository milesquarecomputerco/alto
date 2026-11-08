import { Text } from "ink";
import type { RexBlock } from "../rex.ts";

export const accent = "#7aa2f7";
/** Full-row selection bar; subtle so colored columns stay readable. */
export const selectedBg = "#2a3142";

export type AgentInfo = { block?: RexBlock; sessionId?: string; windowId?: string };

export function AgentBadge({ agent }: { agent?: AgentInfo }) {
  if (!agent?.block) return <Text> </Text>;
  const s = agent.block.status?.state;
  if (s === "working") return <Text color="yellow">● working</Text>;
  if (s === "blocked") return <Text color="magenta">◆ needs you</Text>;
  if (s === "done") return <Text color="green">✓ done</Text>;
  if (s === "error") return <Text color="red">✗ error</Text>;
  if (s === "idle") return <Text color="gray">○ idle</Text>;
  return <Text color="gray">○ open</Text>;
}

export const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(0, n - 1)) + "…" : s);

/** Keeps the cursor inside a scrolled window of `height` rows. */
export function scrollOffset(cursor: number, count: number, height: number) {
  if (count <= height) return 0;
  return Math.min(Math.max(0, cursor - Math.floor(height / 2)), count - height);
}

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "2-digit" });
}
