import { Box, Text } from "ink";
import type { StaleWorktree } from "../cleanup.ts";
import type { DevServer } from "../devservers.ts";
import type { Issue } from "../linear.ts";
import { blockName, isClaude, primaryBlock, windowName } from "../names.ts";
import type { RexBlock, RexSession, RexWindow } from "../rex.ts";
import { linearOrder, stateRank } from "./IssuesList.tsx";
import { AgentBadge, AgentGlyph, agentGlyph, BADGE_W, type Glyph, GroupHeader, PAUSED_GLYPH, selectedBg, stateGlyph, truncate, visibleRange, muted } from "./theme.tsx";

/** `flat` rows belong to the grouped views: no tab number, session shown in its own column. */
export type TreeRow =
  | { kind: "group"; name: string; count: number; glyph?: Glyph; hint?: string }
  | { kind: "session"; session: RexSession; tabs: number }
  | { kind: "window"; session: RexSession; window: RexWindow; index: number; flat?: boolean }
  | { kind: "block"; session: RexSession; window: RexWindow; block: RexBlock; flat?: boolean }
  | { kind: "worktree"; worktree: StaleWorktree }
  /** A paused issue: no pane, listed so it can be resumed (enter) or unpaused (z). */
  | { kind: "paused"; issue: Issue; project: string };

export type SessionsBy = "status" | "linear" | "session";
export const SESSIONS_BY: SessionsBy[] = ["status", "linear", "session"];
type PaneRow = Extract<TreeRow, { kind: "window" | "block" }>;

/** A pane's Linear issue: `issue` is unset when the ID isn't among the fetched issues. */
export type PaneIssue = { identifier: string; issue?: Issue };
export type IssueOf = (b?: RexBlock) => PaneIssue | undefined;

/** For groups with no status of their own (Other, No issue), so titles still line up. */
const NO_GLYPH: Glyph = { char: "·", color: muted };

const STATUS_GROUPS = [
  { state: "blocked", name: "Needs input" },
  { state: "done", name: "Replied" }, // agent finished responding
  { state: "working", name: "Working" },
  { state: "error", name: "Error" },
  { state: "idle", name: "Idle" },
  { state: "agent", name: "Claude · no status" }, // e.g. resumed sessions that haven't reported yet
  { state: undefined, name: "Other", glyph: NO_GLYPH }, // shells, servers
] as const;

const paneState = (b?: RexBlock) => b?.status?.state ?? (b?.process?.command === "claude" ? "agent" : undefined);
const paneRank = (b?: RexBlock) => STATUS_GROUPS.findIndex((g) => g.state === paneState(b));
const rowBlock = (r: PaneRow) => (r.kind === "window" ? primaryBlock(r.window) : r.block);
const at = (r: PaneRow) => rowBlock(r)?.status?.updatedAt ?? "";

/** Every pane as a flat row, minus alto itself (it isn't work to triage). */
function paneRows(sessions: RexSession[], claudeOnly: boolean): PaneRow[] {
  return sessions
    .flatMap((session) =>
      session.windows.flatMap((window, index): PaneRow[] =>
        window.blocks.length === 1
          ? [{ kind: "window" as const, session, window, index, flat: true }]
          : window.blocks.map((block) => ({ kind: "block" as const, session, window, block, flat: true })),
      ),
    )
    .filter((r) => rowBlock(r)?.label !== "alto" && (!claudeOnly || isClaude(rowBlock(r))));
}

type Group = { name: string; rank: number; glyph?: Glyph };

function grouped(panes: PaneRow[], groupOf: (r: PaneRow) => Group, order: (a: PaneRow, b: PaneRow) => number): TreeRow[] {
  const groups = new Map<string, { rank: number; glyph?: Glyph; members: PaneRow[] }>();
  for (const r of panes) {
    const g = groupOf(r);
    const entry = groups.get(g.name) ?? { rank: g.rank, glyph: g.glyph, members: [] };
    entry.members.push(r);
    groups.set(g.name, entry);
  }
  return [...groups]
    .sort(([, a], [, b]) => a.rank - b.rank)
    .flatMap(([name, { glyph, members }]) => [{ kind: "group" as const, name, count: members.length, glyph }, ...members.sort(order)]);
}

/** Every pane grouped by agent status, most urgent first; newest status first within a group. */
export function statusRows(sessions: RexSession[], claudeOnly = false): TreeRow[] {
  const groupOf = (r: PaneRow): Group => {
    const rank = paneRank(rowBlock(r));
    const g = STATUS_GROUPS[rank]!;
    return { name: g.name, rank, glyph: "glyph" in g ? g.glyph : agentGlyph(g.state) };
  };
  return grouped(paneRows(sessions, claudeOnly), groupOf, (a, b) => at(b).localeCompare(at(a)));
}

/** Every pane grouped by its issue's Linear status (In Review first); most urgent agent first within a group. */
export function linearRows(sessions: RexSession[], issueOf: IssueOf, claudeOnly = false): TreeRow[] {
  const groupOf = (r: PaneRow): Group => {
    const p = issueOf(rowBlock(r));
    if (!p) return { name: "No issue", rank: 99, glyph: NO_GLYPH };
    if (!p.issue) return { name: "Unknown status", rank: 98, glyph: NO_GLYPH };
    return { name: p.issue.state.name, rank: stateRank(p.issue.state), glyph: stateGlyph(p.issue.state) };
  };
  return grouped(paneRows(sessions, claudeOnly), groupOf, (a, b) => paneRank(rowBlock(a)) - paneRank(rowBlock(b)) || at(b).localeCompare(at(a)));
}

export function treeRows(sessions: RexSession[], claudeOnly = false): TreeRow[] {
  return sessions.flatMap((session) => {
    // Index before filtering so tab numbers match Rex.
    const windows = session.windows
      .map((window, index) => ({ window, index, blocks: claudeOnly ? window.blocks.filter(isClaude) : window.blocks }))
      .filter((w) => w.blocks.length);
    if (claudeOnly && !windows.length) return [];
    return [
      { kind: "session" as const, session, tabs: windows.length },
      ...windows.flatMap(({ window, index, blocks }) => [
        { kind: "window" as const, session, window, index },
        // Only list panes when a tab is split; a single pane is the tab itself.
        ...(window.blocks.length > 1 ? blocks.map((block) => ({ kind: "block" as const, session, window, block })) : []),
      ]),
    ];
  });
}

/** Worktrees cleanup won't remove on its own, as a group below the panes; x removes one. */
export function staleRows(stale: StaleWorktree[]): TreeRow[] {
  if (!stale.length) return [];
  const rows = [...stale].sort((a, b) => b.idleDays - a.idleDays).map((worktree) => ({ kind: "worktree" as const, worktree }));
  return [{ kind: "group", name: "Stale worktrees", count: rows.length, glyph: NO_GLYPH }, ...rows];
}

/** Paused issues as a section below the panes, collapsed unless `open`. */
export function pausedTreeRows(issues: Issue[], projectOf: (i: Issue) => string, open: boolean): TreeRow[] {
  if (!issues.length) return [];
  const rows = open ? [...issues].sort(linearOrder).map((issue) => ({ kind: "paused" as const, issue, project: projectOf(issue) })) : [];
  return [{ kind: "group", name: "Paused", count: issues.length, glyph: PAUSED_GLYPH, hint: open ? "Z hide" : "Z show" }, ...rows];
}

const LINEAR_W = 24;
const SESSION_W = 20;
const IDLE_W = 13;
/** "● :19200": a pane's local app port, green once every service answers. */
const DEV_W = 9;
/** Cursor gutter plus the 1-char gap kept before the right-hand columns. */
const EDGE_W = 3;

/** Issue ID and its Linear status, e.g. "SIDE-20  In Progress". */
function LinearCell({ pane }: { pane?: PaneIssue }) {
  if (!pane) return <Text> </Text>;
  return (
    <Text>
      <Text color={muted}>{pane.identifier.padEnd(10)}</Text>
      <Text dimColor>{truncate(pane.issue?.state.name ?? "?", LINEAR_W - 11)}</Text>
    </Text>
  );
}

type Props = {
  rows: TreeRow[];
  cursor: number;
  height: number;
  width: number;
  /** Session column in the grouped views; off when filtered to one session. */
  showSession: boolean;
  issueOf: IssueOf;
  /** Status icon before each group title; off for a more minimal view. */
  icons: boolean;
  /** A pane's local dev stack; unset hides the column (no stacks running). */
  devOf?: (b?: RexBlock) => DevServer | undefined;
  /** Narrow terminal: name and agent icon only; the footer has the rest. */
  compact?: boolean;
};

export function SessionsTree({ rows, cursor, height, width, showSession, issueOf, icons, devOf, compact }: Props) {
  const devW = devOf ? DEV_W : 0;
  const { start: offset, end } = visibleRange(rows, cursor, height, (r) => r.kind === "group" || r.kind === "session");
  if (!rows.length) return <Text dimColor>  Nothing here</Text>;
  return (
    <Box flexDirection="column" height={height}>
      {rows.slice(offset, end).map((row, i) => {
        const selected = offset + i === cursor;
        const pre = selected ? "› " : "  ";
        if (row.kind === "group")
          return <GroupHeader key={`g-${row.name}`} name={row.name} count={row.count} glyph={icons ? row.glyph : undefined} hint={row.hint} gap={i > 0} />;
        if (row.kind === "paused") {
          const { issue } = row;
          if (compact)
            return (
              <Box key={`p-${issue.id}`} width={width} backgroundColor={selected ? selectedBg : undefined}>
                <Text bold={selected}>
                  {pre}
                  {"  "}
                  {truncate(issue.title, width - EDGE_W - 4)}
                </Text>
                <Box flexGrow={1} />
                <Text color={PAUSED_GLYPH.color}>{PAUSED_GLYPH.char}</Text>
              </Box>
            );
          return (
            <Box key={`p-${issue.id}`} width={width} backgroundColor={selected ? selectedBg : undefined}>
              <Text bold={selected}>
                {pre}
                {"  "}
                {truncate(issue.title, width - EDGE_W - 2 - (showSession ? SESSION_W : 0) - LINEAR_W - BADGE_W)}
              </Text>
              <Box flexGrow={1} />
              {showSession && (
                <Box width={SESSION_W}>
                  <Text color={muted}>{truncate(row.project, SESSION_W - 1)}</Text>
                </Box>
              )}
              <Box width={LINEAR_W}>
                <LinearCell pane={{ identifier: issue.identifier, issue }} />
              </Box>
              <Box width={BADGE_W}>
                <Text color={PAUSED_GLYPH.color}>{PAUSED_GLYPH.char} paused</Text>
              </Box>
            </Box>
          );
        }
        if (row.kind === "worktree") {
          const w = row.worktree;
          if (compact)
            return (
              <Box key={w.path} width={width} backgroundColor={selected ? selectedBg : undefined}>
                <Text bold={selected}>
                  {pre}
                  {"  "}
                  {truncate(w.name, width - EDGE_W - 2)}
                </Text>
              </Box>
            );
          return (
            <Box key={w.path} width={width} backgroundColor={selected ? selectedBg : undefined}>
              <Text bold={selected}>
                {pre}
                {"  "}
                {truncate(w.name, width - EDGE_W - 2 - (showSession ? SESSION_W : 0) - devW - LINEAR_W - IDLE_W)}
              </Text>
              <Box flexGrow={1} />
              {showSession && (
                <Box width={SESSION_W}>
                  <Text color={muted}>{truncate(w.project, SESSION_W - 1)}</Text>
                </Box>
              )}
              {devOf && <Box width={DEV_W} />}
              <Box width={LINEAR_W}>
                <Text color="yellow">{truncate(w.reason, LINEAR_W - 1)}</Text>
              </Box>
              <Box width={IDLE_W}>
                <Text dimColor>idle {w.idleDays}d</Text>
              </Box>
            </Box>
          );
        }
        if (row.kind === "session")
          return (
            <Box key={row.session.sessionId} width={width} marginTop={i > 0 ? 1 : 0} backgroundColor={selected ? selectedBg : undefined}>
              <Text bold>
                {pre}
                {row.session.label} <Text dimColor>{row.tabs} tabs</Text>
              </Text>
            </Box>
          );
        const isWindow = row.kind === "window";
        const label = isWindow ? windowName(row.window) : blockName(row.block);
        const name = row.flat ? label : isWindow ? `${row.index + 1}  ${label}` : label;
        const block = isWindow ? primaryBlock(row.window) : row.block;
        const key = isWindow ? row.window.windowId : row.block.blockId;
        // A split tab's row stands for the tab; its panes carry their own issue.
        const pane = isWindow && !row.flat && row.window.blocks.length > 1 ? undefined : issueOf(block);
        const indent = row.flat || isWindow ? 2 : 6;
        const dot = isWindow && !row.flat && row.window.active;
        const nameW = width - EDGE_W - indent - (dot ? 2 : 0) - (row.flat && showSession ? SESSION_W : 0) - devW - LINEAR_W - BADGE_W;
        const dev = devOf?.(block);
        if (compact)
          return (
            <Box key={key} width={width} backgroundColor={selected ? selectedBg : undefined}>
              <Text bold={selected}>
                {pre}
                {" ".repeat(indent)}
                {truncate(name, width - EDGE_W - indent - (dot ? 2 : 0) - 2)}
                {dot ? <Text color="cyan"> ●</Text> : ""}
              </Text>
              <Box flexGrow={1} />
              <AgentGlyph agent={{ block }} />
            </Box>
          );
        return (
          <Box key={key} width={width} backgroundColor={selected ? selectedBg : undefined}>
            <Text bold={selected}>
              {pre}
              {" ".repeat(indent)}
              {truncate(name, nameW)}
              {dot ? <Text color="cyan"> ●</Text> : ""}
            </Text>
            <Box flexGrow={1} />
            {row.flat && showSession && (
              <Box width={SESSION_W}>
                <Text color={muted}>{truncate(row.session.label, SESSION_W - 1)}</Text>
              </Box>
            )}
            {devOf && (
              <Box width={DEV_W}>
                {dev && <Text color={dev.ready ? "green" : "yellow"}>● :{dev.port}</Text>}
              </Box>
            )}
            <Box width={LINEAR_W}>
              <LinearCell pane={pane} />
            </Box>
            <Box width={BADGE_W}>
              <AgentBadge agent={{ block }} />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
