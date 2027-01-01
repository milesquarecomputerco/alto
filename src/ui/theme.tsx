import { Box, Text } from "ink";
import type { RexBlock } from "../rex.ts";
import { terminalPalette } from "./palette.ts";

export const accent = "#7aa2f7";
const palette = terminalPalette();
/** Secondary text: ANSI gray unless the terminal's theme makes it unreadable. */
export const muted = palette.muted;
/** Full-row selection bar; subtle so colored columns stay readable. */
export const selectedBg = palette.selectedBg ?? "#2a3142";
/** Text on the bar: the terminal's own foreground on a bar fitted to its theme, white on alto's dark one. */
export const selectedFg = palette.selectedBg ? undefined : "white";

export type AgentInfo = { block?: RexBlock; sessionId?: string; windowId?: string };

export type Glyph = { char: string; color: string };

/** Linear stores its default status colors (API value) but draws them differently; key = API, value = as drawn in Linear. */
const LINEAR_DRAWN: Record<string, string> = {
  "#bec2c8": "#a2a6ac", // Backlog
  "#e2e2e2": "#a6a6a6", // Todo
  "#f2c94c": "#f0bf00", // In Progress
  "#0f783c": "#43bd58", // In Review
  "#5e6ad2": "#5e6ad2", // Done
  "#95a2b3": "#95a2b3", // Canceled, Duplicate
};

/** Linear-style status icon in the status's Linear color; custom colors pass through. In Review is "started", so match it by name. */
export function stateGlyph(state: { type: string; name: string; color?: string }): Glyph {
  const review = state.type === "started" && /review/i.test(state.name);
  const fallback = { completed: "#5e6ad2", canceled: "#95a2b3", backlog: "#bec2c8", started: review ? "#0f783c" : "#f2c94c" }[state.type] ?? "#e2e2e2";
  const raw = state.color?.toLowerCase() ?? fallback;
  const color = LINEAR_DRAWN[raw] ?? raw;
  if (state.type === "completed") return { char: "✓", color };
  if (state.type === "canceled") return { char: "✕", color };
  if (state.type === "started") return { char: review ? "◕" : "◐", color };
  if (state.type === "backlog") return { char: "◌", color };
  return { char: "○", color };
}

const AGENT_GLYPHS: Record<string, Glyph & { label: string }> = {
  working: { char: "●", color: "yellow", label: "working" },
  blocked: { char: "◆", color: "magenta", label: "needs input" },
  done: { char: "◉", color: accent, label: "replied" }, // not "done"/"review": those are Linear statuses; not green: reads as In Review
  error: { char: "✗", color: "red", label: "error" },
  idle: { char: "○", color: muted, label: "idle" },
};

/** Fits the widest badge ("◆ needs input") plus a 1-char gap so labels never wrap. */
export const BADGE_W = Math.max(...Object.values(AGENT_GLYPHS).map((g) => g.char.length + 1 + g.label.length)) + 1;

/** Icon for an agent status; unknown or missing → open/other. */
export const agentGlyph = (state?: string): Glyph => AGENT_GLYPHS[state ?? ""] ?? { char: "○", color: muted };

export function AgentBadge({ agent }: { agent?: AgentInfo }) {
  if (!agent?.block) return <Text> </Text>;
  const s = agent.block.status?.state;
  const g = AGENT_GLYPHS[s ?? ""];
  return <Text color={g?.color ?? muted}>{g ? `${g.char} ${g.label}` : "○ open"}</Text>;
}

/** Just the agent's icon, for compact rows. */
export function AgentGlyph({ agent }: { agent?: AgentInfo }) {
  if (!agent?.block) return <Text> </Text>;
  const g = agentGlyph(agent.block.status?.state);
  return <Text color={g.color}>{g.char}</Text>;
}

/** Below this content width, lists drop to ID, title and agent icon, and the header to one line. */
export const COMPACT_W = 70;

/** Icon for the Paused section in Issues and Sessions. */
export const PAUSED_GLYPH: Glyph = { char: "‖", color: muted };
/** Cycle scope's Unassigned group: no status glyph fits it, and one keeps its title in line with the others. */
export const UNASSIGNED_GLYPH: Glyph = { char: "◇", color: muted };
/** Cycle scope's Not in alto group: issues in projects alto doesn't cover. */
export const OUTSIDE_GLYPH: Glyph = { char: "⊘", color: muted };

/** Section title; `gap` adds a blank line above (skipped at the top of the list). */
export function GroupHeader({ name, count, glyph, color = muted, hint, gap }: { name: string; count: number; glyph?: Glyph; color?: string; hint?: string; gap: boolean }) {
  return (
    <Box marginTop={gap ? 1 : 0}>
      <Text>{"  "}</Text>
      {glyph && <Text color={glyph.color}>{glyph.char} </Text>}
      <Text bold color={color}>
        {name}
      </Text>
      <Text dimColor> {count}</Text>
      {hint && <Text dimColor>  · {hint}</Text>}
    </Box>
  );
}

export const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, Math.max(0, n - 1)) + "…" : s);

/** Lines `s` takes when word-wrapped to `width`. */
export function wrappedLines(s: string, width: number): number {
  let lines = 1;
  let used = 0;
  for (const { length } of s.split(" ")) {
    if (used && used + 1 + length > width) {
      lines++;
      used = length;
    } else used += (used ? 1 : 0) + length;
    // A word longer than the line is split.
    for (; used > width; used -= width) lines++;
  }
  return lines;
}

/** Column width that fits the longest value plus a 1-char gap, within [min, max]. */
export const fitWidth = (values: string[], min: number, max: number) =>
  Math.min(max, Math.max(min, ...values.map((v) => v.length + 1)));

/** Keeps the cursor inside a scrolled window of `height` rows. */
export function scrollOffset(cursor: number, count: number, height: number) {
  if (count <= height) return 0;
  return Math.min(Math.max(0, cursor - Math.floor(height / 2)), count - height);
}

/**
 * Rows [start, end) that fit in `height` lines. Group headers take 2 lines (blank above + title),
 * 1 at the top, so a plain row-count window would push the cursor off-screen.
 */
export function visibleRange<T>(rows: T[], cursor: number, height: number, isGroup: (r: T) => boolean) {
  const fill = (start: number) => {
    let end = start;
    for (let used = 0; end < rows.length; end++) {
      used += isGroup(rows[end]!) ? (end === start ? 1 : 2) : 1;
      if (used > height) break;
    }
    return end;
  };
  let start = scrollOffset(cursor, rows.length, height);
  while (start < cursor && fill(start) <= cursor) start++;
  return { start, end: fill(start) };
}

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "2-digit" });
}
