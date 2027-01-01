import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { accent, muted } from "./theme.tsx";

/** "● 2 working": how many agents are in a state. */
export type HeaderCount = { glyph: string; n: number; label: string; color: string };

type Props<T extends string> = {
  tabs: { id: T; label: string }[];
  tab: T;
  width: number;
  /** Right end of the tab bar, before the app's name; zeros are skipped. */
  counts: HeaderCount[];
  /** Project filter row; omitted on views it doesn't apply to. */
  chips?: string[];
  chip?: string;
  /** Shown at the right end of the chip row, e.g. the current grouping. */
  chipsRight?: ReactNode;
  hint: string;
  /** Narrow terminal: one line with the current tab, its chip and `counts`; the rest is under ?. */
  compact?: boolean;
  /** Compact only: the scope shown (e.g. "Cycle 12, 4d left"); the full header has it in `chipsRight`. */
  issuesScope?: string;
};

/**
 * How much of the tab bar fits: count labels go first, then the app's name, then the space between tabs, then the
 * names of the other tabs. An overflowing bar would wrap inside each tab ("1 Iss / ues").
 */
function fitTabs(labels: string[], counts: HeaderCount[], width: number) {
  const tabsW = (gap: number) => labels.reduce((n, l) => n + l.length + 2, 0) + gap * labels.length;
  const rightW = (long: boolean, name: boolean) =>
    [...counts.map((c) => `${c.glyph} ${c.n}${long ? ` ${c.label} ` : ""}`), ...(name ? ["alto"] : [])].join(" ").length;
  const steps = [
    { gap: 3, long: true, name: true },
    { gap: 3, long: false, name: true },
    { gap: 2, long: false, name: true },
    { gap: 2, long: false, name: false },
    { gap: 1, long: false, name: false },
  ];
  const fit = steps.find((s) => tabsW(s.gap) + rightW(s.long, s.name) <= width);
  return fit ? { ...fit, names: true } : { gap: 2, long: false, name: false, names: false };
}

/** Numbered tabs, a rule, then a sub-row of project chips and a dim hint line. */
export function Header<T extends string>({ tabs, tab, width, counts, chips, chip, chipsRight, hint, compact, issuesScope }: Props<T>) {
  const shown = counts.filter((c) => c.n > 0);
  const right = (long: boolean, name: boolean) => (
    <Box flexShrink={0} columnGap={1}>
      {shown.map((c) => (
        <Text key={c.label} color={c.color}>
          {c.glyph} {c.n}
          {long ? ` ${c.label} ` : ""}
        </Text>
      ))}
      {name && <Text bold>alto</Text>}
    </Box>
  );
  if (compact) {
    const i = tabs.findIndex((t) => t.id === tab);
    return (
      <Box>
        <Text color={accent} bold wrap="truncate-end">
          <Text dimColor>{i + 1}</Text> {tabs[i]?.label}
          {issuesScope ? <Text color={muted} bold={false}> · {issuesScope}</Text> : null}
          {chips && chip ? <Text color={muted} bold={false}> · {chip}</Text> : null}
        </Text>
        <Box flexGrow={1} />
        {right(false, false)}
      </Box>
    );
  }
  const bar = fitTabs(tabs.map((t) => t.label), shown, width);
  return (
    <Box flexDirection="column">
      <Box>
        {tabs.map((t, i) => (
          <Box key={t.id} marginRight={bar.gap} flexShrink={0}>
            <Text color={tab === t.id ? accent : muted} bold={tab === t.id}>
              <Text dimColor={tab !== t.id}>{i + 1}</Text>
              {bar.names || tab === t.id ? ` ${t.label}` : ""}
            </Text>
          </Box>
        ))}
        <Box flexGrow={1} />
        {right(bar.long, bar.name)}
      </Box>
      <Text color="#3b4252">{"─".repeat(width)}</Text>
      {chips ? (
        <Box>
          {chips.map((c) => (
            <Box key={c} marginRight={2}>
              <Text color={c === chip ? accent : muted} bold={c === chip}>
                {c}
              </Text>
            </Box>
          ))}
          <Box flexGrow={1} />
          {chipsRight}
        </Box>
      ) : (
        <Text> </Text>
      )}
      {/* One line: wrapping pushes the list down past its fixed height. Full keys are under ?. */}
      <Text dimColor wrap="truncate-end">{fitHint(hint, width)}</Text>
    </Box>
  );
}

const MORE = "? more";

/** Keep whole " · " segments that fit on one line; point the rest at the ? overlay. */
export function fitHint(hint: string, width: number): string {
  if (hint.length <= width) return hint;
  const kept: string[] = [];
  for (const seg of hint.split(" · ")) {
    if ([...kept, seg, MORE].join(" · ").length > width) break;
    kept.push(seg);
  }
  return [...kept, MORE].join(" · ");
}
