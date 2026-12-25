import { Box, Text } from "ink";
import { accent } from "./theme.tsx";
import { rexKey } from "../keys.ts";

type Section = {
  title: string;
  tab?: string;
  keys: [key: string, action: string][];
};

/** Every key alto and its Rex bindings (rex/alto.lua) respond to. Keep in sync with App.tsx and the README. */
export const KEY_SECTIONS: Section[] = [
  {
    title: "Everywhere",
    keys: [
      ["1-7 / tab", "switch view"],
      ["j k / ↑ ↓", "move"],
      ["g", "go to session, tab, issue"],
      ["p 1-9", "jump to Nth Rex session"],
      ["0", "open or focus the captain"],
      ["n", "new issue (quick capture; reopens a failed one)"],
      ["tab (in n)", "also start it in background"],
      ["@ (in n)", "pick project"],
      [`${process.platform === "darwin" ? "⌥" : "alt+"}←→ ^w ^u (in n)`, "word jump, delete"],
      ["f", "feedback about alto, to its maintainer"],
      ["r", "refresh"],
      ["U", "update alto, when a new version is out"],
      ["?", "this list (/ search)"],
      ["q", "quit"],
    ],
  },
  {
    title: "Issues · Backlog",
    tab: "issues",
    keys: [
      ["enter", "launch or focus agent"],
      ["S", "launch in a split"],
      ["b", "launch in background"],
      ["A", "pick agent, then launch"],
      ["x", "mark (enter/S/b launch all)"],
      ["esc", "clear marks or filter"],
      ["space / e", "show or hide sub-issues"],
      ["F", "sub-issues only, without parents"],
      ["v", "whose issues: Issues mine/cycle, Backlog mine/unassigned/all"],
      ["enter / b (not mine)", "assign to me, then launch (asks if someone else's)"],
      ["i", "issue details: description, comments"],
      ["o", "open in Linear"],
      ["O", "open PR (GitHub or Linear, per Settings)"],
      ["P", "move to another project"],
      ["s", "change status"],
      ["M", "merge PR, or land locally"],
      ["C", "have the agent fix merge conflicts"],
      ["z", "pause: close agent, move to Paused"],
      ["X", "close agent, remove worktree"],
      ["Z", "show or hide Paused"],
      ["/", "filter"],
      ["← → / h l", "filter by project"],
    ],
  },
  {
    title: "Sessions",
    tab: "sessions",
    keys: [
      ["enter", "jump to session, tab, pane"],
      ["i", "the pane's issue details"],
      ["o", "open local app (linctl), else issue"],
      ["x", "close tab/pane, remove worktree"],
      ["z", "pause or unpause the pane's issue"],
      ["X", "close the pane's issue, remove worktree"],
      ["W", "remove all stale worktrees (asks first)"],
      ["Z", "show or hide Paused"],
      ["s", "group by status/Linear/session"],
      ["c", "Claude Code panes only"],
      ["← → / h l", "filter by session"],
    ],
  },
  {
    title: "Today",
    tab: "today",
    keys: [
      ["← → / h l", "brief or list"],
      ["enter", "launch/focus issue, open PR"],
      ["S", "launch in a split"],
      ["i", "issue details"],
      ["o", "open in Linear or GitHub"],
      ["R", "rewrite brief"],
    ],
  },
  {
    title: "Log",
    tab: "log",
    keys: [
      ["← → / h l", "day, week, month"],
      ["[ ]", "previous / next period"],
      ["R", "rewrite"],
      ["D", "sign off (day)"],
    ],
  },
  {
    title: "Stats",
    tab: "stats",
    keys: [
      ["← → / h l", "range"],
      ["m M", "metric"],
      ["s", "by issue or project"],
      ["c", "show or hide chart"],
      ["enter / S", "launch or focus agent"],
      ["o", "open in Linear"],
    ],
  },
  {
    title: "Settings",
    tab: "settings",
    keys: [
      ["← → / h l", "change value"],
      ["enter / space", "next value (Claude CLI: edit the path)"],
      ["a", "add a project"],
    ],
  },
  {
    title: "Rex",
    keys: [
      ["ctrl+0", "back to alto"],
      ["homeKeys (config)", "your own keys back to alto"],
      [rexKey("cmd+t"), "new tab in project repo"],
    ],
  },
  {
    title: "Rex · agent pane",
    keys: [
      [rexKey("cmd+shift+i"), "open issue"],
      [rexKey("cmd+shift+r"), "open PR"],
      [rexKey("cmd+shift+option+r"), "PR split, other zoom"],
      [rexKey("cmd+shift+e"), "open worktree in editor"],
      [rexKey("cmd+shift+l"), "lazygit in a split"],
      [rexKey("cmd+shift+option+l"), "lazygit popup"],
      [rexKey("cmd+shift+b"), "preview in a split"],
      [rexKey("cmd+shift+m"), "merge PR"],
      [rexKey("cmd+shift+x"), "close agent, remove worktree"],
    ],
  },
  {
    title: "Rex · captain",
    keys: [
      [rexKey("cmd+shift+o"), "go to the agent whose PR is open"],
      [rexKey("cmd+shift+m"), "merge the open PR, show the next"],
    ],
  },
];

const KEY_W = Math.max(...KEY_SECTIONS.flatMap((s) => s.keys.map(([k]) => k.length))) + 2;
const ACTION_W = Math.max(...KEY_SECTIONS.flatMap((s) => s.keys.map(([, a]) => a.length)));
const COL_W = KEY_W + ACTION_W + 4;

/** Sections whose title, keys or actions contain `query` (case-insensitive). A title match keeps the whole section. */
export function filterSections(query: string): Section[] {
  const q = query.trim().toLowerCase();
  if (!q) return KEY_SECTIONS;
  return KEY_SECTIONS.flatMap((s) => {
    if (s.title.toLowerCase().includes(q)) return [s];
    const keys = s.keys.filter(([k, a]) => k.toLowerCase().includes(q) || a.toLowerCase().includes(q));
    return keys.length ? [{ ...s, keys }] : [];
  });
}

/** Packs sections into `n` columns in order, starting a new column once one passes the average height. */
function packColumns(sections: Section[], n: number): Section[][] {
  const heights = sections.map((s) => s.keys.length + 2);
  const target = heights.reduce((a, b) => a + b, 0) / n;
  const cols: Section[][] = [[]];
  let h = 0;
  sections.forEach((s, i) => {
    if (h > 0 && h + heights[i]! / 2 > target && cols.length < n) (cols.push([]), (h = 0));
    cols.at(-1)!.push(s);
    h += heights[i]!;
  });
  return cols;
}

const columnCount = (width: number) => Math.max(1, Math.min(4, Math.floor((width - 4) / COL_W)));
/** Rows inside the border: the overlay's height less border and the title line. */
const bodyHeight = (height: number) => height - 3;

/** How far j can scroll before the last key is at the bottom. */
export function keysMaxScroll(width: number, height: number, query = "") {
  const tallest = Math.max(0, ...packColumns(filterSections(query), columnCount(width)).map((col) => col.reduce((h, s) => h + s.keys.length + 2, 0)));
  return Math.max(0, tallest - bodyHeight(height));
}

/** `tab` highlights the current view's section ("backlog" shares the Issues one). `query` filters it; `typing` shows the cursor. */
export function KeysOverlay({
  tab,
  width,
  height,
  offset,
  query,
  typing,
}: {
  tab: string;
  width: number;
  height: number;
  offset: number;
  query: string;
  typing: boolean;
}) {
  const current = tab === "backlog" ? "issues" : tab;
  const sections = filterSections(query);
  const cols = packColumns(sections, columnCount(width));
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} height={height} overflow="hidden">
      <Box flexShrink={0}>
        <Text color={accent}>Keys</Text>
        {(typing || query) && (
          <Text>
            {"  "}
            <Text color={accent}>/</Text>
            {query}
            {typing && <Text inverse> </Text>}
          </Text>
        )}
        <Box flexGrow={1} />
        <Text dimColor>
          {typing ? "enter done · esc clear" : query ? "j/k scroll · / search · esc clear" : "j/k scroll · / search · esc / ? close"}
        </Text>
      </Box>
      <Box height={bodyHeight(height)} flexShrink={0} overflow="hidden">
        <Box marginTop={-offset} flexShrink={0}>
          {sections.length === 0 && (
            <Box marginTop={1}>
              <Text dimColor>No keys match "{query}"</Text>
            </Box>
          )}
          {cols.map((col, i) => (
            <Box key={i} flexDirection="column" width={COL_W} flexShrink={0}>
              {col.map((s) => (
                <Box key={s.title} flexDirection="column" marginTop={1} flexShrink={0}>
                  <Text bold color={s.tab === current ? accent : undefined}>
                    {s.title}
                  </Text>
                  {s.keys.map(([k, a]) => (
                    <Text key={k + a}>
                      <Text color="cyan">{k.padEnd(KEY_W)}</Text>
                      <Text dimColor={s.tab !== undefined && s.tab !== current}>{a}</Text>
                    </Text>
                  ))}
                </Box>
              ))}
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  );
}
