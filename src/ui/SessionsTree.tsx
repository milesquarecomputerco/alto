import { Box, Text } from "ink";
import type { RexBlock, RexSession, RexWindow } from "../rex.ts";
import { AgentBadge, scrollOffset, truncate } from "./theme.tsx";

export type TreeRow =
  | { kind: "session"; session: RexSession }
  | { kind: "window"; session: RexSession; window: RexWindow; index: number }
  | { kind: "block"; session: RexSession; window: RexWindow; block: RexBlock };

/** Rex's default tab label is "Window <id>"; the terminal title (Claude sets one per task) reads better. */
export const windowName = (w: RexWindow) =>
  w.label.startsWith("Window ") ? w.blocks.find((b) => b.title)?.title || w.label : w.label;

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

const windowAgent = (w: RexWindow) => w.blocks.find((b) => b.status) ?? w.blocks[0];

export function SessionsTree({ rows, cursor, height, width }: { rows: TreeRow[]; cursor: number; height: number; width: number }) {
  const offset = scrollOffset(cursor, rows.length, height);
  return (
    <Box flexDirection="column" height={height}>
      {rows.slice(offset, offset + height).map((row, i) => {
        const selected = offset + i === cursor;
        const pre = selected ? "› " : "  ";
        if (row.kind === "session")
          return (
            <Text key={row.session.sessionId} inverse={selected} bold>
              {pre}
              {row.session.label} <Text dimColor>{row.session.windows.length} tabs</Text>
            </Text>
          );
        const isWindow = row.kind === "window";
        const name = isWindow ? `${row.index + 1}  ${windowName(row.window)}` : row.block.title || row.block.label;
        const block = isWindow ? windowAgent(row.window) : row.block;
        const key = isWindow ? row.window.windowId : row.block.blockId;
        return (
          <Box key={key} width={width}>
            <Text inverse={selected}>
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
