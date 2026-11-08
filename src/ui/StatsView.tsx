import { Box, Text } from "ink";
import type { Issue } from "../linear.ts";
import { emptyLine, type Line, type Metric, metricValue, OTHER, type Stats } from "../stats.ts";
import { Columns, fitColumns, Legend, xAxis } from "./charts.tsx";
import { accent, scrollOffset, selectedBg, truncate } from "./theme.tsx";

export function fmtTokens(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

export function fmtDuration(ms: number) {
  const m = Math.round(ms / 60_000);
  if (!m) return ms ? "<1m" : "0m";
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export const METRICS: { id: Metric; label: string; fmt: (n: number) => string }[] = [
  { id: "tokens", label: "tokens", fmt: fmtTokens },
  { id: "time", label: "agent time", fmt: fmtDuration },
  { id: "issues", label: "issues done", fmt: String },
  { id: "prs", label: "PRs merged", fmt: String },
];
const metricOf = (id: Metric) => METRICS.find((m) => m.id === id)!;

/**
 * One Dark, in an order checked with the dataviz palette validator (dark, on #282c34): its orange and
 * green look alike with deuteranopia, so they never stack next to each other.
 */
const CHART_COLORS = ["#61afef", "#d19a66", "#56b6c2", "#e06c75", "#c678dd", "#98c379"];
const OTHER_COLOR = "#5c6370";
/** Table bars show one measure, so one color; the chart carries project identity. */
const BAR_COLOR = "#56b6c2";

/** The top projects by tokens keep a color; the rest fold into Other. */
function chartSeries(stats: Stats) {
  const named = stats.projects.map((p) => p.name).filter((n) => n !== OTHER);
  const folded = [...named.slice(CHART_COLORS.length), ...(stats.projects.some((p) => p.name === OTHER) ? [OTHER] : [])];
  const list = [
    ...named.slice(0, CHART_COLORS.length).map((name, i) => ({ name, members: [name], color: CHART_COLORS[i]! })),
    ...(folded.length ? [{ name: OTHER, members: folded, color: OTHER_COLOR }] : []),
  ];
  return { list, colorOf: (project: string) => list.find((s) => s.members.includes(project))?.color ?? OTHER_COLOR };
}

export type StatsGroup = "issue" | "project";
export type StatsRow = { key: string; id?: string; label: string; project: string; issue?: Issue; line: Line };

/** Table rows for the metric, biggest first; rows with none of it are left out. */
export function statsRows(stats: Stats, metric: Metric, group: StatsGroup): StatsRow[] {
  const rows: StatsRow[] =
    group === "project"
      ? stats.projects.map((p) => ({ key: p.name, label: p.name, project: p.name, line: p.line }))
      : stats.issues.map((i) => ({ key: i.id, id: i.id, label: i.title ?? i.id, project: i.project, issue: i.issue, line: i.line }));
  return rows.filter((r) => metricValue(r.line, metric) > 0).sort((a, b) => metricValue(b.line, metric) - metricValue(a.line, metric));
}

/** "in 1.2k · cache write 95k · cache read 3.6M · out 25k" */
export const tokenBreakdown = (l: Line) =>
  `in ${fmtTokens(l.input)} · cache write ${fmtTokens(l.cacheWrite)} · cache read ${fmtTokens(l.cacheRead)} · out ${fmtTokens(l.output)}`;

export function StatsFooter({ row }: { row?: StatsRow }) {
  if (!row) return <Text dimColor>Nothing selected</Text>;
  return (
    <Box flexDirection="column">
      <Text bold>
        {row.id ? `${row.id} ` : ""}
        {row.label}
        {row.id ? <Text color="gray"> · {row.project}</Text> : null}
      </Text>
      <Text color="gray">{METRICS.map((m) => `${m.label} ${m.fmt(metricValue(row.line, m.id))}`).join(" · ")}</Text>
      <Text color="gray">tokens: {tokenBreakdown(row.line)}</Text>
    </Box>
  );
}

/** The four totals; the one the chart and table show is highlighted. */
function Tiles({ total, metric }: { total: Line; metric: Metric }) {
  return (
    <Box flexShrink={0}>
      <Text>{"  "}</Text>
      {METRICS.map((m) => {
        const on = m.id === metric;
        return (
          <Box key={m.id} flexDirection="column" marginRight={5}>
            <Text bold color={on ? accent : undefined} dimColor={!on}>
              {m.fmt(metricValue(total, m.id))}
            </Text>
            <Text color={on ? accent : "gray"} dimColor={!on}>
              {m.label}
              {on ? " ▴" : ""}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}

type TableProps = { rows: StatsRow[]; metric: Metric; group: StatsGroup; cursor: number; height: number; width: number; colorOf: (project: string) => string };

function Table({ rows, metric, group, cursor, height, width, colorOf }: TableProps) {
  const m = metricOf(metric);
  const byIssue = group === "issue";
  const idW = byIssue ? 10 : 0;
  const projW = byIssue ? 16 : 0;
  const labelW = Math.min(byIssue ? 46 : 30, Math.max(16, width - 2 - idW - projW - 9 - 24));
  const barW = Math.max(0, width - 2 - idW - labelW - projW - 9 - 2);
  const max = rows[0] ? metricValue(rows[0].line, metric) : 0;
  const offset = scrollOffset(cursor, rows.length, height - 1);
  return (
    <Box flexDirection="column" height={height}>
      <Text>
        <Text bold color="gray">
          {`  By ${group}`.padEnd(2 + idW + labelW + projW)}
        </Text>
        <Text dimColor>{m.label.padStart(9)}</Text>
      </Text>
      {!rows.length && <Text dimColor>  No {m.label} in this range</Text>}
      {rows.slice(offset, offset + height - 1).map((r, i) => {
        const sel = offset + i === cursor;
        const v = metricValue(r.line, metric);
        return (
          <Box key={r.key} width={width} flexShrink={0} backgroundColor={sel ? selectedBg : undefined}>
            <Text color={sel ? "white" : "gray"}>{sel ? "› " : "  "}</Text>
            {byIssue ? <Text color="gray">{r.id!.padEnd(idW)}</Text> : <Text color={colorOf(r.project)}>■ </Text>}
            <Text bold={sel}>{truncate(r.label, labelW - 1).padEnd(byIssue ? labelW : labelW - 2)}</Text>
            {byIssue && <Text color="gray">{truncate(r.project, projW - 1).padEnd(projW)}</Text>}
            <Text>{m.fmt(v).padStart(9)}</Text>
            <Text color={BAR_COLOR}>{"  " + "▇".repeat(Math.round((v / (max || 1)) * barW))}</Text>
          </Box>
        );
      })}
    </Box>
  );
}

type Props = { stats: Stats | null; rows: StatsRow[]; metric: Metric; group: StatsGroup; showChart: boolean; cursor: number; height: number; width: number; status: string };

export function StatsView({ stats, rows, metric, group, showChart, cursor, height, width, status }: Props) {
  if (!stats) return <Text dimColor>  {status}</Text>;
  const m = metricOf(metric);
  const { list, colorOf } = chartSeries(stats);
  // One day has nothing to chart.
  const chart = showChart && stats.days.length > 1;
  const chartH = Math.max(4, Math.min(12, Math.floor(height * 0.4)));
  const { colW, gap } = fitColumns(stats.days.length, width - 11);
  const EMPTY = emptyLine();
  /** A series' value on one day, or over the whole range. */
  const valueOf = (members: string[], day?: string) =>
    members.reduce((n, p) => n + metricValue((day ? stats.cell(day, p) : stats.projects.find((x) => x.name === p)?.line) ?? EMPTY, metric), 0);
  const legend = list.map((s) => ({ name: s.name, color: s.color, value: m.fmt(valueOf(s.members)) }));
  const legendLines = Math.max(1, Math.ceil(legend.reduce((n, l) => n + l.name.length + l.value.length + 6, 0) / (width - 2)));
  // Tiles (2) + blank; chart + axis + day labels + legend + blank.
  const tableH = height - 3 - (chart ? chartH + 2 + legendLines + 1 : 0);
  return (
    <Box flexDirection="column" height={height}>
      <Tiles total={stats.total} metric={metric} />
      <Text> </Text>
      {chart && (
        <Box flexDirection="column" flexShrink={0}>
          <Columns stacks={stats.days.map((d) => list.map((s) => valueOf(s.members, d)))} colors={list.map((s) => s.color)} height={chartH} colW={colW} gap={gap} yLabel={m.fmt} />
          <Text color="gray">{xAxis(stats.days, colW, gap)}</Text>
          <Legend items={legend} />
          <Text> </Text>
        </Box>
      )}
      <Table rows={rows} metric={metric} group={group} cursor={cursor} height={Math.max(3, tableH)} width={width} colorOf={colorOf} />
    </Box>
  );
}
