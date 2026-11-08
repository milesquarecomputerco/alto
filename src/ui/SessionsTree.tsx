import { Box, Text } from "ink";
import { blockName, primaryBlock, windowName } from "../names.ts";
import type { RexBlock, RexSession, RexWindow } from "../rex.ts";
import { AgentBadge, scrollOffset, selectedBg, truncate } from "./theme.tsx";

export type TreeRow =
  | { kind: "session"; session: RexSession }
  | { kind: "window"; session: RexSession; window: RexWindow; index: number }
  | { kind: "block"; session: RexSession; window: RexWindow; block: RexBlock };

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

export function SessionsTree({ rows, cursor, height, width }: { rows: TreeRow[]; cursor: number; height: number; width: number }) {
  const offset = scrollOffset(cursor, rows.length, height);
  return (
    <Box flexDirection="column" height={height}>
      {rows.slice(offset, offset + height).map((row, i) => {
        const selected = offset + i === cursor;
        const pre = selected ? "› " : "  ";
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
        const name = isWindow ? `${row.index + 1}  ${windowName(row.window)}` : blockName(row.block);
        const block = isWindow ? primaryBlock(row.window) : row.block;
        const key = isWindow ? row.window.windowId : row.block.blockId;
        return (
          <Box key={key} width={width} backgroundColor={selected ? selectedBg : undefined}>
            <Text bold={selected}>
              {pre}
              {isWindow ? "  " : "      "}
              {truncate(name, width - 30)}
              {isWindow && row.window.active ? <Text color="cyan"> ●</Text> : ""}
            </Text>
            <Box flexGrow={1} />
            <Box width={13}>
              <AgentBadge agent={{ block }} />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
