import { Box, Text } from "ink";
import { accent, truncate } from "./theme.tsx";

export type PaletteItem = { key: string; label: string; detail: string; run: () => void };

/** Subsequence match; consecutive and early hits score higher. */
export function fuzzy(query: string, text: string): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let score = 0;
  let ti = 0;
  let last = -2;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    score += found === last + 1 ? 3 : 1;
    score -= found * 0.01;
    last = found;
    ti = found + 1;
  }
  return score;
}

export function filterItems(items: PaletteItem[], query: string) {
  return items
    .map((item) => ({ item, score: fuzzy(query, `${item.label} ${item.detail}`) }))
    .filter((x): x is { item: PaletteItem; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

export function Palette({ prompt = "go to", query, items, cursor, width }: { prompt?: string; query: string; items: PaletteItem[]; cursor: number; width: number }) {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} width={width}>
      <Text>
        <Text color={accent}>{prompt} › </Text>
        {query}
        <Text inverse> </Text>
      </Text>
      {items.slice(0, 12).map((item, i) => (
        <Box key={item.key}>
          <Text inverse={i === cursor}>{truncate(item.label, width - 26)}</Text>
          <Box flexGrow={1} />
          <Text dimColor>{item.detail}</Text>
        </Box>
      ))}
      {items.length === 0 && <Text dimColor>No matches</Text>}
    </Box>
  );
}
