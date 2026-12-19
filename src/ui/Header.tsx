import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { accent, muted } from "./theme.tsx";

type Props<T extends string> = {
  tabs: { id: T; label: string }[];
  tab: T;
  width: number;
  right: ReactNode;
  /** Project filter row; omitted on views it doesn't apply to. */
  chips?: string[];
  chip?: string;
  /** Shown at the right end of the chip row, e.g. the current grouping. */
  chipsRight?: ReactNode;
  hint: string;
  /** Narrow terminal: one line with the current tab, its chip and `right`; the rest is under ?. */
  compact?: boolean;
  /** Compact only: the scope shown (e.g. "Cycle 12, 4d left"); the full header has it in `chipsRight`. */
  issuesScope?: string;
};

/** Numbered tabs, a rule, then a sub-row of project chips and a dim hint line. */
export function Header<T extends string>({ tabs, tab, width, right, chips, chip, chipsRight, hint, compact, issuesScope }: Props<T>) {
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
        {right}
      </Box>
    );
  }
  return (
    <Box flexDirection="column">
      <Box>
        {tabs.map((t, i) => (
          <Box key={t.id} marginRight={3}>
            <Text color={tab === t.id ? accent : muted} bold={tab === t.id}>
              <Text dimColor={tab !== t.id}>{i + 1}</Text> {t.label}
            </Text>
          </Box>
        ))}
        <Box flexGrow={1} />
        {right}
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
