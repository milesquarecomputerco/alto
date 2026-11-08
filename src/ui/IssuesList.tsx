import { Box, Text } from "ink";
import type { Issue } from "../linear.ts";
import { AgentBadge, type AgentInfo, fmtDate, scrollOffset, truncate } from "./theme.tsx";

export type IssueRow = { kind: "group"; name: string; count: number } | { kind: "issue"; issue: Issue };

const STATE_ORDER: Record<string, number> = { started: 0, unstarted: 1 };

/** Grouped by status like Linear's Active view: In Progress first, then Todo. */
export function issueRows(issues: Issue[]): IssueRow[] {
  const groups = new Map<string, Issue[]>();
  const sorted = [...issues].sort(
    (a, b) => (STATE_ORDER[a.state.type] ?? 9) - (STATE_ORDER[b.state.type] ?? 9) || b.updatedAt.localeCompare(a.updatedAt),
  );
  for (const i of sorted) groups.set(i.state.name, [...(groups.get(i.state.name) ?? []), i]);
  return [...groups].flatMap(([name, list]) => [
    { kind: "group" as const, name, count: list.length },
    ...list.map((issue) => ({ kind: "issue" as const, issue })),
  ]);
}

type Props = { rows: IssueRow[]; cursor: number; height: number; width: number; agents: Map<string, AgentInfo> };

export function IssuesList({ rows, cursor, height, width, agents }: Props) {
  const offset = scrollOffset(cursor, rows.length, height);
  const titleWidth = Math.max(20, width - 52);
  return (
    <Box flexDirection="column" height={height}>
      {rows.slice(offset, offset + height).map((row, i) => {
        const selected = offset + i === cursor;
        if (row.kind === "group")
          return (
            <Text key={`g-${row.name}`} bold color="gray">
              {"  "}▾ {row.name} <Text dimColor>{row.count}</Text>
            </Text>
          );
        const { issue } = row;
        const meta = [
          issue.subIssues.total ? `${issue.subIssues.done}/${issue.subIssues.total}` : "",
          issue.prs ? `${issue.prs} PR${issue.prs > 1 ? "s" : ""}` : "",
          issue.labels[0] ?? "",
        ].filter(Boolean).join(" · ");
        return (
          <Box key={issue.id} width={width}>
            <Text inverse={selected}>
              {selected ? "› " : "  "}
              <Text color="gray">{issue.identifier.padEnd(8)}</Text>
              {truncate(issue.title, titleWidth).padEnd(titleWidth)}
            </Text>
            <Box flexGrow={1} />
            <Box width={22}>
              <Text dimColor>{truncate(meta, 21)}</Text>
            </Box>
            <Box width={13}>
              <AgentBadge agent={agents.get(issue.identifier)} />
            </Box>
            <Text dimColor>{fmtDate(issue.updatedAt)}</Text>
          </Box>
        );
      })}
    </Box>
  );
}

export function IssueFooter({ issue, agent }: { issue?: Issue; agent?: AgentInfo }) {
  if (!issue) return <Text dimColor>No issue selected</Text>;
  const status = agent?.block?.status;
  return (
    <Box flexDirection="column">
      <Text bold>{issue.title}</Text>
      <Text color="gray">
        {issue.identifier} · {issue.state.name} · {issue.project ?? issue.team} · {issue.branchName}
      </Text>
      <Text color="gray">
        {agent?.block
          ? `agent: ${status?.state ?? "open"}${status?.msg ? ` — ${status.msg}` : ""}`
          : issue.url}
      </Text>
    </Box>
  );
}
