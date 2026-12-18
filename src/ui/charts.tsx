import { Box, Text } from "ink";
import { muted } from "./theme.tsx";

/** Width of the y-axis gutter: a label like "367.5M", a space, then the axis line. */
export const Y_AXIS = 9;
const BLOCKS = " ▁▂▃▄▅▆▇█";
const RULE = "#3b4252";

/** Column width and gap so `n` columns fit in `w` cells. */
export function fitColumns(n: number, w: number) {
  const per = Math.floor(w / Math.max(1, n));
  if (per >= 3) return { colW: Math.min(6, per - 1), gap: 1 };
  if (per === 2) return { colW: 1, gap: 1 };
  return { colW: 1, gap: 0 };
}

/** Day labels under the columns: weekday names for a week, else the date every 7th day back from today. */
export function xAxis(days: string[], colW: number, gap: number) {
  const step = colW + gap;
  const cells = Array.from({ length: days.length * step }, () => " ");
  const short = days.length <= 10;
  days.forEach((d, i) => {
    if (!short && (days.length - 1 - i) % 7) return;
    const label = short ? new Date(`${d}T12:00`).toLocaleDateString("en-US", { weekday: "short" }).slice(0, colW >= 3 ? 3 : 2) : String(Number(d.slice(8)));
    for (let j = 0; j < label.length && i * step + j < cells.length; j++) cells[i * step + j] = label[j]!;
  });
  return " ".repeat(Y_AXIS) + cells.join("");
}

/**
 * Stacked columns in eighth-blocks, `stacks[column][series]`. A cell takes the color of the series
 * under its top edge, so a series thinner than one cell can disappear into its neighbor.
 */
export function Columns({ stacks, colors, height, colW, gap, yLabel }: { stacks: number[][]; colors: string[]; height: number; colW: number; gap: number; yLabel: (n: number) => string }) {
  const max = Math.max(0, ...stacks.map((s) => s.reduce((a, b) => a + b, 0)));
  const scale = max ? (height * 8) / max : 0;
  const cum = stacks.map((s) => {
    let c = 0;
    return s.map((v) => Math.round((c += v) * scale));
  });
  const rows = [];
  for (let r = height - 1; r >= 0; r--) {
    const label = r === height - 1 ? yLabel(max) : r === 0 ? "0" : "";
    rows.push(
      <Text key={r} wrap="truncate">
        <Text color={muted}>{label.padStart(Y_AXIS - 2)} </Text>
        <Text color={RULE}>│</Text>
        {cum.map((c, col) => {
          const fill = Math.max(0, Math.min(8, (c[c.length - 1] ?? 0) - r * 8));
          const series = c.findIndex((x) => x > r * 8 + (fill === 8 ? 4 : fill - 1));
          return (
            <Text key={col} color={fill ? colors[series] : undefined}>
              {(fill ? BLOCKS[fill]! : " ").repeat(colW) + " ".repeat(gap)}
            </Text>
          );
        })}
      </Text>,
    );
  }
  return (
    <Box flexDirection="column" flexShrink={0}>
      {rows}
      <Text color={RULE}>{" ".repeat(Y_AXIS - 1) + "└" + "─".repeat(stacks.length * (colW + gap))}</Text>
    </Box>
  );
}

export function Legend({ items }: { items: { name: string; color: string; value: string }[] }) {
  return (
    <Box flexWrap="wrap" paddingLeft={2} flexShrink={0}>
      {items.map((it) => (
        <Box key={it.name} marginRight={3}>
          <Text color={it.color}>■ </Text>
          <Text>{it.name}</Text>
          <Text color={muted}> {it.value}</Text>
        </Box>
      ))}
    </Box>
  );
}
