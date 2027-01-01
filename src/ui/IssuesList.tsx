import { Box, Text } from "ink";
import type { Cycle, Issue } from "../linear.ts";
import { accent, AgentBadge, AgentGlyph, type AgentInfo, BADGE_W, fitWidth, fmtDate, type Glyph, GroupHeader, PAUSED_GLYPH, OUTSIDE_GLYPH, selectedBg, selectedFg, UNASSIGNED_GLYPH, stateGlyph, truncate, visibleRange, muted } from "./theme.tsx";

export type IssueRow =
  /** `hint` follows the count, e.g. how to open the collapsed Paused section. */
  | { kind: "group"; name: string; count: number; glyph?: Glyph; hint?: string }
  /** `parent` is set on sub-issue rows shown under an expanded issue. */
  | { kind: "issue"; issue: Issue; parent?: Issue };

/** In Review first (closest to done), then other started states, Todo, Backlog, then finished. In Review is a "started" state, so match by name. */
const STATE_TYPE_RANK: Record<string, number> = { unstarted: 2, backlog: 3, completed: 4, canceled: 5 };
export const stateRank = (s: Issue["state"]) => (s.type === "started" ? (/review/i.test(s.name) ? 0 : 1) : (STATE_TYPE_RANK[s.type] ?? 9));
const PRIORITY_NAMES = ["No priority", "Urgent", "High", "Medium", "Low"];
// Linear stores "no priority" as 0; sort it last.
const priorityRank = (p: number) => (p === 0 ? 5 : p);
/** Matches Linear's "Ordering: Priority": priority first, then the manual drag order within it. */
export const linearOrder = (a: Issue, b: Issue) => priorityRank(a.priority) - priorityRank(b.priority) || a.prioritySortOrder - b.prioritySortOrder;

function grouped(issues: Issue[], groupOf: (i: Issue) => string, expanded: Set<string>, glyphOf?: (i: Issue) => Glyph): IssueRow[] {
  const groups = new Map<string, Issue[]>();
  for (const i of issues) groups.set(groupOf(i), [...(groups.get(groupOf(i)) ?? []), i]);
  return [...groups].flatMap(([name, list]) => [
    { kind: "group" as const, name, count: list.length, glyph: glyphOf?.(list[0]!) },
    ...list.flatMap((issue) => [
      { kind: "issue" as const, issue },
      ...(expanded.has(issue.id) ? issue.children.map((c) => ({ kind: "issue" as const, issue: c, parent: issue })) : []),
    ]),
  ]);
}

/**
 * Each parent swapped for its open sub-issues assigned to me, listed as top-level issues.
 * A parent with none left stays, and so does a paused one (its sub-issues are paused with it).
 */
export function subIssuesOnly(issues: Issue[], paused: Set<string>): Issue[] {
  return issues.flatMap((i) => {
    if (paused.has(i.identifier)) return [i];
    const open = i.children.filter((c) => c.mine && c.state.type !== "completed" && c.state.type !== "canceled");
    return open.length ? open : [i];
  });
}

/** Grouped by status: In Review, In Progress, then Todo. */
export function issueRows(issues: Issue[], expanded: Set<string>): IssueRow[] {
  const sorted = [...issues].sort(
    (a, b) => stateRank(a.state) - stateRank(b.state) || linearOrder(a, b),
  );
  return grouped(sorted, (i) => i.state.name, expanded, (i) => stateGlyph(i.state));
}

const byStatus = (a: Issue, b: Issue) => stateRank(a.state) - stateRank(b.state) || linearOrder(a, b);

/**
 * The cycle: what's free to take first, then everyone's issues grouped by status like Mine. Issues in projects alto
 * doesn't cover (`outside`) come last in their own group, so the cycle reads as whole; enter picks a repo for them.
 */
export function cycleRows(issues: Issue[], expanded: Set<string>, outside: (i: Issue) => boolean): IssueRow[] {
  const ours = issues.filter((i) => !outside(i));
  const free = ours.filter((i) => !i.assignee).sort(byStatus);
  // Unassigned first here too, then by status.
  const rest = issues.filter(outside).sort((a, b) => Number(!!a.assignee) - Number(!!b.assignee) || byStatus(a, b));
  return [
    ...(free.length ? grouped(free, () => "Unassigned", expanded, () => UNASSIGNED_GLYPH) : []),
    ...issueRows(ours.filter((i) => i.assignee), expanded),
    ...(rest.length ? grouped(rest, () => "Not in alto", expanded, () => OUTSIDE_GLYPH).map((r) => (r.kind === "group" ? { ...r, hint: "enter picks a repo" } : r)) : []),
  ];
}

/** "Cycle 12, 4d left"; with several teams, each one's number and days: "Cycle · SIDE 12 4d, ENG 40 2d". */
export function cycleLabel(cycles: Cycle[], now = Date.now()): string {
  const left = (c: Cycle) => {
    const days = Math.ceil((new Date(c.endsAt).getTime() - now) / 86_400_000);
    return days > 0 ? `${days}d` : "ends today";
  };
  if (cycles.length === 1) return `Cycle ${cycles[0]!.number}, ${left(cycles[0]!).replace(/d$/, "d left")}`;
  return `Cycle · ${cycles.map((c) => `${c.team} ${c.number} ${left(c)}`).join(", ")}`;
}

/** Paused issues as one section below the rest, collapsed unless `open`. */
export function pausedRows(issues: Issue[], open: boolean, expanded: Set<string>): IssueRow[] {
  if (!issues.length) return [];
  const rows = open ? grouped([...issues].sort(linearOrder), () => "Paused", expanded).slice(1) : [];
  return [{ kind: "group", name: "Paused", count: issues.length, glyph: PAUSED_GLYPH, hint: open ? "Z hide" : "Z show" }, ...rows];
}

/** Backlog grouped by priority, so what's next is at the top. */
export function backlogRows(issues: Issue[], expanded: Set<string>): IssueRow[] {
  const sorted = [...issues].sort(linearOrder);
  return grouped(sorted, (i) => PRIORITY_NAMES[i.priority] ?? "No priority", expanded);
}

type Props = {
  rows: IssueRow[];
  cursor: number;
  height: number;
  width: number;
  agents: Map<string, AgentInfo>;
  projectOf: (i: Issue) => string;
  cols: IssueColumns;
  expanded: Set<string>;
  /** Status icon before each group title; off for a more minimal view. */
  icons: boolean;
  /** Issue identifiers marked for a batch launch. */
  marked: Set<string>;
  /** Narrow terminal: ID, title and agent icon only; the footer has the rest. */
  compact?: boolean;
};

/** Sub-issue status glyph. */
function StateGlyph({ state }: { state: Issue["state"] }) {
  const g = stateGlyph(state);
  return <Text color={g.color}>{g.char} </Text>;
}

const META_W = 22;
const DATE_W = 6;
const EXPANDER_W = 2;
/** Columns give way until the title gets this much. */
const TITLE_MIN = 28;

/** First name, "me" for mine, "—" when unassigned. */
const assigneeLabel = (i: Issue) => (i.mine ? "me" : i.assignee ? i.assignee.split(" ")[0]! : "—");

type ColumnOpts = {
  projectOf: (i: Issue) => string;
  showProject: boolean;
  /** Cycle scope, and Backlog's Unassigned and All scopes: a column with each issue's assignee. */
  showAssignee?: boolean;
};

/** Column widths; 0 hides the column. */
export type IssueColumns = { id: number; title: number; assignee: number; project: number; meta: number; date: number };

/**
 * Sized from all rows, not just the visible window, so columns don't shift while scrolling. They always add up to at
 * most `width`: Ink wraps an overflowing row, which pushes the others out of the list. When the title gets tight the
 * date goes first, then the metadata (the footer shows it instead), then long project names are cut.
 */
export function issueColumns(rows: IssueRow[], width: number, { projectOf, showProject, showAssignee }: ColumnOpts): IssueColumns {
  // Includes sub-issues so expanding one doesn't shift the columns; IDs like LIN-92868 overflow a fixed 8.
  const id = fitWidth(rows.flatMap((r) => (r.kind === "issue" ? [r.issue.identifier, ...r.issue.children.map((c) => c.identifier)] : [])), 8, 12);
  // Wider when a team scope adds the Linear project ("Platform · Billing").
  const projects = showProject ? rows.flatMap((r) => (r.kind === "issue" && !r.parent ? [projectOf(r.issue)] : [])) : [];
  let project = showProject ? fitWidth(projects, 8, projects.some((p) => p.includes(" · ")) ? 32 : 22) : 0;
  const assignee = showAssignee ? fitWidth(rows.flatMap((r) => (r.kind === "issue" ? [r.issue, ...r.issue.children].map(assigneeLabel) : [])), 4, 12) : 0;
  let meta = META_W;
  let date = DATE_W;
  const left = () => width - 2 - EXPANDER_W - id - assignee - project - meta - BADGE_W - (date && date + 1);
  if (left() < TITLE_MIN) date = 0;
  if (left() < TITLE_MIN) meta = 0;
  if (left() < TITLE_MIN) project = Math.min(project, Math.max(8, project - (TITLE_MIN - left())));
  // Capped so metadata sits next to the title; only the date hugs the right edge.
  return { id, title: Math.min(64, Math.max(8, left())), assignee, project, meta, date };
}

/** Cursor and mark share the 2-char gutter: "›" for the cursor, "●" for a marked issue. */
function Gutter({ selected, marked }: { selected: boolean; marked: boolean }) {
  return (
    <Text>
      <Text color={selected ? selectedFg : muted}>{selected ? "›" : " "}</Text>
      <Text color={accent}>{marked ? "●" : " "}</Text>
    </Text>
  );
}

export function IssuesList({ rows, cursor, height, width, agents, projectOf, cols, expanded, icons, marked, compact }: Props) {
  const { start: offset, end } = visibleRange(rows, cursor, height, (r) => r.kind === "group");
  const { id: idW, title: titleW, assignee: assigneeW, project: projectW, meta: metaW, date: dateW } = cols;
  // Gutter, ID, title, then the agent icon pinned to the right edge.
  const compactTitleW = Math.max(8, width - 2 - idW - 2);
  if (!rows.length) return <Text dimColor>  Nothing here</Text>;
  return (
    <Box flexDirection="column" height={height}>
      {rows.slice(offset, end).map((row, i) => {
        const selected = offset + i === cursor;
        if (row.kind === "group")
          return <GroupHeader key={`g-${row.name}`} name={row.name} count={row.count} glyph={icons ? row.glyph : undefined} hint={row.hint} gap={i > 0} />;
        const { issue, parent } = row;
        const done = issue.state.type === "completed" || issue.state.type === "canceled";
        if (compact)
          return (
            <Box key={parent ? `${parent.id}-${issue.id}` : issue.id} width={width} backgroundColor={selected ? selectedBg : undefined}>
              <Gutter selected={selected} marked={marked.has(issue.identifier)} />
              {/* Sub-issues lead with their status icon, so they read as nested. */}
              {parent ? <StateGlyph state={issue.state} /> : null}
              <Text color={muted}>{issue.identifier.padEnd(idW)}</Text>
              <Text bold={selected} dimColor={done && !selected}>
                {truncate(issue.title, compactTitleW - 1 - (parent ? 2 : 0))}
              </Text>
              <Box flexGrow={1} />
              <AgentGlyph agent={agents.get(issue.identifier)} />
            </Box>
          );
        if (parent)
          return (
            <Box key={`${parent.id}-${issue.id}`} width={width} backgroundColor={selected ? selectedBg : undefined}>
              <Gutter selected={selected} marked={marked.has(issue.identifier)} />
              <Text>{" ".repeat(EXPANDER_W)}</Text>
              <StateGlyph state={issue.state} />
              <Text color={muted}>{issue.identifier.padEnd(idW)}</Text>
              <Text bold={selected} dimColor={done && !selected}>
                {truncate(issue.title, titleW - 3).padEnd(titleW - 2)}
              </Text>
              {assigneeW > 0 && <Text color={muted}>{truncate(assigneeLabel(issue), assigneeW - 1).padEnd(assigneeW)}</Text>}
              {projectW > 0 && <Text>{" ".repeat(projectW)}</Text>}
              {metaW > 0 && <Text dimColor>{truncate(issue.state.name, metaW - 1).padEnd(metaW)}</Text>}
              <Box width={BADGE_W}>
                <AgentBadge agent={agents.get(issue.identifier)} />
              </Box>
            </Box>
          );
        const meta = [
          issue.subIssues.total ? `${issue.subIssues.done}/${issue.subIssues.total}` : "",
          issue.prs ? `${issue.prs} PR${issue.prs > 1 ? "s" : ""}` : "",
          issue.labels[0] ?? "",
        ].filter(Boolean).join(" · ");
        return (
          <Box key={issue.id} width={width} backgroundColor={selected ? selectedBg : undefined}>
            <Gutter selected={selected} marked={marked.has(issue.identifier)} />
            <Text dimColor>{issue.children.length ? (expanded.has(issue.id) ? "▾ " : "▸ ") : "  "}</Text>
            <Text color={muted}>{issue.identifier.padEnd(idW)}</Text>
            <Text bold={selected}>{truncate(issue.title, titleW - 1).padEnd(titleW)}</Text>
            {assigneeW > 0 && <Text color={muted}>{truncate(assigneeLabel(issue), assigneeW - 1).padEnd(assigneeW)}</Text>}
            {projectW > 0 && <Text color={muted}>{truncate(projectOf(issue), projectW - 1).padEnd(projectW)}</Text>}
            {metaW > 0 && <Text dimColor>{truncate(meta, metaW - 1).padEnd(metaW)}</Text>}
            <Box width={BADGE_W}>
              <AgentBadge agent={agents.get(issue.identifier)} />
            </Box>
            <Box flexGrow={1} />
            {dateW > 0 && <Text dimColor>{fmtDate(issue.updatedAt).padStart(dateW)}</Text>}
          </Box>
        );
      })}
    </Box>
  );
}

export function IssueFooter({ issue, agent, project, compact }: { issue?: Issue; agent?: AgentInfo; project?: string; compact?: boolean }) {
  if (!issue) return <Text dimColor>No issue selected</Text>;
  const status = agent?.block?.status;
  // Compact and narrow rows drop sub-issue progress, PRs and label, so the footer shows them (ahead of the project, which
  // gets truncated first) in place of the branch.
  const meta = [issue.subIssues.total ? `${issue.subIssues.done}/${issue.subIssues.total}` : "", issue.prs ? `${issue.prs} PR${issue.prs > 1 ? "s" : ""}` : "", issue.labels[0] ?? ""];
  // Someone else's or unassigned (Backlog's other scopes): say whose.
  const owner = !issue.mine && issue.assignee !== undefined ? (issue.assignee ?? "Unassigned") : "";
  const parts = compact ? [issue.identifier, issue.state.name, owner, ...meta, project] : [issue.identifier, issue.state.name, owner, project, issue.branchName];
  // One line each: a wrapped line pushes the screen past the terminal's height.
  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">{issue.title}</Text>
      <Text color={muted} wrap="truncate-end">
        {parts.filter(Boolean).join(" · ")}
      </Text>
      <Text color={muted} wrap="truncate-end">
        {agent?.block
          ? `agent: ${status?.state ?? "open"}${status?.msg ? ` — ${status.msg}` : ""}`
          : issue.prUrls[0]
            ? `PR ${issue.prUrls[0]}${issue.prUrls.length > 1 ? ` +${issue.prUrls.length - 1} more` : ""}  (O to open)`
            : issue.url}
      </Text>
    </Box>
  );
}
