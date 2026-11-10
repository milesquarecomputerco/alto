import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { accent } from "./theme.tsx";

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
};

/** Numbered tabs, a rule, then a sub-row of project chips and a dim hint line. */
export function Header<T extends string>({ tabs, tab, width, right, chips, chip, chipsRight, hint }: Props<T>) {
  return (
    <Box flexDirection="column">
      <Box>
        {tabs.map((t, i) => (
          <Box key={t.id} marginRight={3}>
            <Text color={tab === t.id ? accent : "gray"} bold={tab === t.id}>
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
              <Text color={c === chip ? accent : "gray"} bold={c === chip}>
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
      <Text dimColor wrap="truncate-end">{hint}</Text>
    </Box>
  );
}
