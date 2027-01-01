import { Box, Text } from "ink";
import type { PR } from "../github.ts";
import type { Issue } from "../linear.ts";
import { linearOrder } from "./IssuesList.tsx";
import { AgentBadge, type AgentInfo, fitWidth, GroupHeader, selectedBg, selectedFg, truncate, visibleRange, muted } from "./theme.tsx";

export type TodayRow =
  | { kind: "group"; name: string; count: number }
  | { kind: "issue"; issue: Issue; note?: { text: string; color: string } }
  | { kind: "pr"; pr: PR; note: { text: string; color: string } };

export type TodayData = { done: Issue[]; open: PR[]; merged: PR[] };

/** Start of yesterday, local time: "since yesterday" still covers last night after midnight. */
export function briefCutoff(now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

const UP_NEXT = 3;

function prNote(pr: PR): { text: string; color: string } {
  if (pr.mergedAt) return { text: "merged", color: "magenta" };
  if (pr.conflicts) return { text: "✗ merge conflicts", color: "red" };
  if (pr.checks === "FAILURE" || pr.checks === "ERROR") return { text: "✗ checks failing", color: "red" };
  if (pr.review === "CHANGES_REQUESTED") return { text: "changes requested", color: "red" };
  if (pr.isDraft) return { text: "draft", color: muted };
  if (pr.checks === "PENDING" || pr.checks === "EXPECTED") return { text: "checks running", color: "yellow" };
  return { text: "✓ ready", color: "green" };
}

/**
 * The brief, top to bottom by urgency:
 * needs you → ready to merge → in progress → up next → done since yesterday. Empty sections are dropped.
 */
export function todayRows(issues: Issue[], data: TodayData, agents: Map<string, AgentInfo>): TodayRow[] {
  const all = issues.flatMap((i) => [i, ...i.children]);
  const stuck = (i: Issue) => ["blocked", "error"].includes(agents.get(i.identifier)?.block?.status?.state ?? "");
  const prBroken = (p: PR) => p.conflicts || p.checks === "FAILURE" || p.checks === "ERROR" || p.review === "CHANGES_REQUESTED";
  const prReady = (p: PR) => !p.isDraft && !prBroken(p) && (p.checks === "SUCCESS" || p.checks === null);

  const needsIssues = all.filter(stuck);
  const shown = new Set(needsIssues.map((i) => i.id));
  const inProgress = issues.filter((i) => i.state.type === "started" && !shown.has(i.id));
  const upNext = issues.filter((i) => i.state.type === "unstarted").sort(linearOrder).slice(0, UP_NEXT);
  const doneIds = new Set(data.done.map((i) => i.identifier));

  const sections: [string, TodayRow[]][] = [
    [
      "Needs you",
      [
        ...needsIssues.map((issue): TodayRow => ({ kind: "issue", issue })),
        ...data.open.filter(prBroken).map((pr): TodayRow => ({ kind: "pr", pr, note: prNote(pr) })),
      ],
    ],
    ["Ready to merge", data.open.filter(prReady).map((pr) => ({ kind: "pr", pr, note: prNote(pr) }))],
    ["In progress", inProgress.map((issue) => ({ kind: "issue", issue }))],
    ["Up next", upNext.map((issue) => ({ kind: "issue", issue }))],
    [
      "Done since yesterday",
      [
        ...data.done.map((issue): TodayRow => ({ kind: "issue", issue, note: { text: "✓ done", color: "green" } })),
        // A merged PR whose issue is already listed adds nothing.
        ...data.merged.filter((p) => !p.issue || !doneIds.has(p.issue)).map((pr): TodayRow => ({ kind: "pr", pr, note: prNote(pr) })),
      ],
    ],
  ];
  return sections.filter(([, rows]) => rows.length).flatMap(([name, rows]) => [{ kind: "group" as const, name, count: rows.length }, ...rows]);
}

/** "Sat Nov 7 · 1 needs you · 2 ready to merge · 5 done since yesterday" */
export function todaySummary(rows: TodayRow[]) {
  const count = (name: string) => rows.reduce((n, r) => (r.kind === "group" && r.name === name ? r.count : n), 0);
  const date = new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const needs = count("Needs you");
  const ready = count("Ready to merge");
  const done = count("Done since yesterday");
  const parts = [
    needs && `${needs} need${needs === 1 ? "s" : ""} you`,
    ready && `${ready} ready to merge`,
    done && `${done} done since yesterday`,
  ].filter(Boolean);
  return [date, ...parts].join(" · ");
}

type Props = {
  rows: TodayRow[];
  cursor: number;
  height: number;
  width: number;
  agents: Map<string, AgentInfo>;
  projectOf: (i: Issue) => string;
  /** Shown when there are no rows */
  status: string;
};

const ID_W = 10;
const NOTE_W = 18;

const whereOf = (row: Extract<TodayRow, { kind: "issue" | "pr" }>, projectOf: (i: Issue) => string) =>
  row.kind === "issue" ? projectOf(row.issue) : row.pr.repo.split("/")[1]!;

export function TodayView({ rows, cursor, height, width, agents, projectOf, status }: Props) {
  const { start: offset, end } = visibleRange(rows, cursor, height, (r) => r.kind === "group");
  const WHERE_W = fitWidth(rows.flatMap((r) => (r.kind === "group" ? [] : [whereOf(r, projectOf)])), 8, Math.min(22, width - 2 - ID_W - NOTE_W - 1 - 20));
  const titleW = Math.min(70, Math.max(20, width - 2 - ID_W - WHERE_W - NOTE_W - 1));
  if (!rows.length) return <Text dimColor>  {status}</Text>;
  return (
    <Box flexDirection="column" height={height}>
      {rows.slice(offset, end).map((row, i) => {
        const selected = offset + i === cursor;
        if (row.kind === "group")
          return <GroupHeader key={`g-${row.name}`} name={row.name} count={row.count} color={row.name === "Needs you" ? "magenta" : muted} gap={i > 0} />;
        const id = row.kind === "issue" ? row.issue.identifier : `#${row.pr.number}`;
        const title = row.kind === "issue" ? row.issue.title : row.pr.title;
        const where = whereOf(row, projectOf);
        return (
          <Box key={row.kind === "issue" ? `i-${row.issue.id}` : `p-${row.pr.url}`} width={width} backgroundColor={selected ? selectedBg : undefined}>
            <Text color={selected ? selectedFg : muted}>{selected ? "› " : "  "}</Text>
            <Text color={muted}>{id.padEnd(ID_W)}</Text>
            <Text bold={selected}>{truncate(title, titleW - 1).padEnd(titleW)}</Text>
            <Text color={muted}>{truncate(where, WHERE_W - 1).padEnd(WHERE_W)}</Text>
            <Box width={NOTE_W}>
              {row.note ? <Text color={row.note.color}>{row.note.text}</Text> : <AgentBadge agent={row.kind === "issue" ? agents.get(row.issue.identifier) : undefined} />}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
