import { Box, Text } from "ink";
import { blockName, primaryBlock, windowName } from "../names.ts";
import type { RexBlock, RexSession, RexWindow } from "../rex.ts";
import { AgentBadge, scrollOffset, selectedBg, truncate } from "./theme.tsx";

/** `flat` rows belong to the by-status view: no tab number, session shown in its own column. */
export type TreeRow =
  | { kind: "group"; name: string; count: number }
  | { kind: "session"; session: RexSession }
  | { kind: "window"; session: RexSession; window: RexWindow; index: number; flat?: boolean }
  | { kind: "block"; session: RexSession; window: RexWindow; block: RexBlock; flat?: boolean };

export type SessionsBy = "status" | "session";
type PaneRow = Extract<TreeRow, { kind: "window" | "block" }>;

const STATUS_GROUPS = [
  { state: "blocked", name: "Needs you" },
  { state: "working", name: "Working" },
  { state: "error", name: "Error" },
  { state: "done", name: "Done" },
  { state: "idle", name: "Idle" },
  { state: "agent", name: "Claude · no status" }, // e.g. resumed sessions that haven't reported yet
  { state: undefined, name: "Other" }, // shells, servers
] as const;

const paneState = (b?: RexBlock) => b?.status?.state ?? (b?.process?.command === "claude" ? "agent" : undefined);
const rowBlock = (r: PaneRow) => (r.kind === "window" ? primaryBlock(r.window) : r.block);

/** Every pane grouped by agent status, most urgent first; newest status first within a group. */
export function statusRows(sessions: RexSession[]): TreeRow[] {
  const panes: PaneRow[] = sessions.flatMap((session) =>
    session.windows.flatMap((window, index): PaneRow[] =>
      window.blocks.length === 1
        ? [{ kind: "window" as const, session, window, index, flat: true }]
        : window.blocks.map((block) => ({ kind: "block" as const, session, window, block, flat: true })),
    ),
  ).filter((r) => rowBlock(r)?.label !== "alto"); // alto itself isn't work to triage
  const at = (r: PaneRow) => rowBlock(r)?.status?.updatedAt ?? "";
  return STATUS_GROUPS.flatMap(({ state, name }) => {
    const members = panes.filter((r) => paneState(rowBlock(r)) === state).sort((a, b) => at(b).localeCompare(at(a)));
    return members.length ? [{ kind: "group" as const, name, count: members.length }, ...members] : [];
  });
}

export function treeRows(sessions: RexSession[]): TreeRow[] {
  return sessions.flatMap((session) => [
    { kind: "session" as const, session },
    ...session.windows.flatMap((window, index) => [
      { kind: "window" as const, session, window, index },
      // Only list panes when a tab is split; a single pane is the tab itself.
      ...(window.blocks.length > 1 ? window.blocks.map((block) => ({ kind: "block" as const, session, window, block })) : []),
    ]),
  ]);
}

type Props = { rows: TreeRow[]; cursor: number; height: number; width: number; /** Session column in the by-status view; off when filtered to one session. */ showSession: boolean };

export function SessionsTree({ rows, cursor, height, width, showSession }: Props) {
  const offset = scrollOffset(cursor, rows.length, height);
  return (
    <Box flexDirection="column" height={height}>
      {rows.slice(offset, offset + height).map((row, i) => {
        const selected = offset + i === cursor;
        const pre = selected ? "› " : "  ";
        if (row.kind === "group")
          return (
            <Box key={`g-${row.name}`} marginTop={offset + i > 0 ? 1 : 0}>
              <Text bold color="gray">
                {"  "}
                {row.name}
              </Text>
              <Text dimColor> {row.count}</Text>
            </Box>
          );
        if (row.kind === "session")
          return (
            <Box key={row.session.sessionId} width={width} backgroundColor={selected ? selectedBg : undefined}>
              <Text bold>
                {pre}
                {row.session.label} <Text dimColor>{row.session.windows.length} tabs</Text>
              </Text>
            </Box>
          );
        const isWindow = row.kind === "window";
        const label = isWindow ? windowName(row.window) : blockName(row.block);
        const name = row.flat ? label : isWindow ? `${row.index + 1}  ${label}` : label;
        const block = isWindow ? primaryBlock(row.window) : row.block;
        const key = isWindow ? row.window.windowId : row.block.blockId;
        return (
          <Box key={key} width={width} backgroundColor={selected ? selectedBg : undefined}>
            <Text bold={selected}>
              {pre}
              {row.flat || isWindow ? "  " : "      "}
              {truncate(name, width - (row.flat ? 50 : 30))}
              {isWindow && !row.flat && row.window.active ? <Text color="cyan"> ●</Text> : ""}
            </Text>
            <Box flexGrow={1} />
            {row.flat && showSession && (
              <Box width={20}>
                <Text color="gray">{truncate(row.session.label, 19)}</Text>
              </Box>
            )}
            <Box width={13}>
              <AgentBadge agent={{ block }} />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
