import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { execa } from "execa";
import type { Config } from "../config.ts";
import { fetchIssues, type Issue } from "../linear.ts";
import { launch, type LaunchMode } from "../launch.ts";
import * as rex from "../rex.ts";
import { readState } from "../state.ts";
import { IssueFooter, IssuesList, issueRows } from "./IssuesList.tsx";
import { filterItems, Palette, type PaletteItem } from "./Palette.tsx";
import { blockName, windowName } from "../names.ts";
import { SessionsTree, treeRows } from "./SessionsTree.tsx";
import { accent, type AgentInfo } from "./theme.tsx";

type Tab = "issues" | "sessions";
type Mode = "normal" | "palette" | "filter" | "jump" | "confirm";
type Flash = { text: string; color: string };

const REX_POLL_MS = 3_000;
const LINEAR_POLL_MS = 60_000;

/** Finds the pane running an issue's agent: by the launch record, or by a block labeled with the issue ID. */
function agentsByIssue(tree: rex.RexSession[]): Map<string, AgentInfo> {
  const launches = readState().launches;
  const byBlock = new Map(Object.values(launches).map((l) => [l.blockId, l.issue]));
  const map = new Map<string, AgentInfo>();
  for (const s of tree)
    for (const w of s.windows)
      for (const b of w.blocks) {
        const issue = byBlock.get(b.blockId) ?? (/^[A-Z]+-\d+$/.test(b.label) ? b.label : undefined);
        if (issue) map.set(issue, { block: b, sessionId: s.sessionId, windowId: w.windowId });
      }
  return map;
}

export function App({ config }: { config: Config }) {
  const { exit } = useApp();
  const { columns, rows: termRows } = useWindowSize();
  const [tab, setTab] = useState<Tab>("issues");
  const [mode, setMode] = useState<Mode>("normal");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [tree, setTree] = useState<rex.RexSession[]>([]);
  const [issueCursor, setIssueCursor] = useState(1);
  const [treeCursor, setTreeCursor] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [paletteCursor, setPaletteCursor] = useState(0);
  const [confirm, setConfirm] = useState<{ message: string; run: () => Promise<void> } | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [loading, setLoading] = useState(true);
  const busy = useRef(false);

  const say = useCallback((text: string, color = "gray") => setFlash({ text, color }), []);

  const refreshIssues = useCallback(async () => {
    try {
      setIssues(await fetchIssues());
    } catch (e) {
      say((e as Error).message, "red");
    } finally {
      setLoading(false);
    }
  }, [say]);

  const refreshTree = useCallback(async () => {
    try {
      setTree(await rex.snapshot());
    } catch (e) {
      say(`Rex: ${(e as Error).message}`, "red");
    }
  }, [say]);

  useEffect(() => {
    void refreshIssues();
    void refreshTree();
    const a = setInterval(refreshTree, REX_POLL_MS);
    const b = setInterval(refreshIssues, LINEAR_POLL_MS);
    return () => (clearInterval(a), clearInterval(b));
  }, [refreshIssues, refreshTree]);

  const agents = useMemo(() => agentsByIssue(tree), [tree]);
  const visibleIssues = useMemo(() => {
    const f = filter.toLowerCase();
    return f ? issues.filter((i) => `${i.identifier} ${i.title} ${i.project ?? ""}`.toLowerCase().includes(f)) : issues;
  }, [issues, filter]);
  const iRows = useMemo(() => issueRows(visibleIssues), [visibleIssues]);
  const tRows = useMemo(() => treeRows(tree), [tree]);

  // Keep cursors in range and off group headers as data changes.
  useEffect(() => {
    setIssueCursor((c) => {
      const clamped = Math.min(c, iRows.length - 1);
      return iRows[clamped]?.kind === "group" ? Math.min(clamped + 1, iRows.length - 1) : Math.max(0, clamped);
    });
  }, [iRows]);
  useEffect(() => setTreeCursor((c) => Math.max(0, Math.min(c, tRows.length - 1))), [tRows]);

  const selectedIssue = iRows[issueCursor]?.kind === "issue" ? (iRows[issueCursor] as { issue: Issue }).issue : undefined;

  const run = useCallback(
    async (label: string, fn: () => Promise<string | void>) => {
      if (busy.current) return;
      busy.current = true;
      say(`${label}…`, "cyan");
      try {
        const warning = await fn();
        say(warning || `${label} ✓`, warning ? "yellow" : "green");
        void refreshTree();
      } catch (e) {
        say((e as Error).message, "red");
      } finally {
        busy.current = false;
      }
    },
    [say, refreshTree],
  );

  const jump = (sessionId: string, windowId?: string, blockId?: string, label = "Jumping") =>
    run(label, () => rex.jumpTo(sessionId, windowId, blockId));

  const openIssue = (issue: Issue, mode: LaunchMode) => {
    const agent = agents.get(issue.identifier);
    if (agent?.sessionId && mode === "tab") return jump(agent.sessionId, agent.windowId, agent.block?.blockId, `Focusing ${issue.identifier}`);
    return run(`Launching ${issue.identifier}`, async () => (await launch(issue, config, mode)).warning);
  };

  const paletteItems = useMemo<PaletteItem[]>(
    () => [
      ...tree.map((s) => ({ key: s.sessionId, label: s.label, detail: "session", run: () => jump(s.sessionId) })),
      ...tree.flatMap((s) =>
        s.windows.map((w) => ({ key: w.windowId, label: windowName(w), detail: `tab · ${s.label}`, run: () => jump(s.sessionId, w.windowId) })),
      ),
      ...issues.map((i) => ({ key: i.id, label: `${i.identifier} ${i.title}`, detail: i.state.name, run: () => void openIssue(i, "tab") })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tree, issues, agents],
  );
  const paletteMatches = useMemo(() => filterItems(paletteItems, query), [paletteItems, query]);

  const moveIssue = (delta: number) =>
    setIssueCursor((c) => {
      let n = c;
      do n += delta;
      while (n >= 0 && n < iRows.length && iRows[n]!.kind === "group");
      return n < 0 || n >= iRows.length ? c : n;
    });

  useInput((input, key) => {
    if (key.ctrl && input === "c") return exit();

    if (mode === "confirm") {
      if (input === "y" && confirm) void run("Closing", confirm.run);
      setConfirm(null);
      setMode("normal");
      return;
    }

    if (mode === "jump") {
      setMode("normal");
      const s = tree[Number(input) - 1];
      if (s) void jump(s.sessionId, undefined, undefined, `Jumping to ${s.label}`);
      return;
    }

    if (mode === "palette" || mode === "filter") {
      const setText = mode === "palette" ? setQuery : setFilter;
      if (key.escape) {
        if (mode === "filter") setFilter("");
        return setMode("normal");
      }
      if (key.return) {
        if (mode === "palette") paletteMatches[paletteCursor]?.run();
        return setMode("normal");
      }
      if (mode === "palette" && (key.downArrow || (key.ctrl && input === "n")))
        return setPaletteCursor((c) => Math.min(c + 1, Math.min(paletteMatches.length, 12) - 1));
      if (mode === "palette" && (key.upArrow || (key.ctrl && input === "p"))) return setPaletteCursor((c) => Math.max(0, c - 1));
      if (key.backspace || key.delete) return setText((q) => q.slice(0, -1));
      if (input && !key.ctrl && !key.meta) {
        setPaletteCursor(0);
        setText((q) => q + input);
      }
      return;
    }

    // normal mode
    if (input === "q") return exit();
    if (input === "1") return setTab("issues");
    if (input === "2") return setTab("sessions");
    if (key.tab) return setTab((t) => (t === "issues" ? "sessions" : "issues"));
    if (input === "g") {
      setQuery("");
      setPaletteCursor(0);
      return setMode("palette");
    }
    if (input === "p") return (say("Jump to session: press 1-9", "cyan"), setMode("jump"));
    if (input === "r") {
      say("Refreshing…");
      void refreshIssues();
      void refreshTree();
      return;
    }

    const down = key.downArrow || input === "j";
    const up = key.upArrow || input === "k";

    if (tab === "issues") {
      if (down) return moveIssue(1);
      if (up) return moveIssue(-1);
      if (input === "/") return setMode("filter");
      if (key.escape && filter) return setFilter("");
      if (!selectedIssue) return;
      if (key.return) return void openIssue(selectedIssue, "tab");
      if (input === "S") return void openIssue(selectedIssue, "split");
      if (input === "o") return void execa("open", [selectedIssue.url]);
      return;
    }

    const row = tRows[treeCursor];
    if (down) return setTreeCursor((c) => Math.min(c + 1, tRows.length - 1));
    if (up) return setTreeCursor((c) => Math.max(c - 1, 0));
    if (!row) return;
    if (key.return) {
      if (row.kind === "session") return void jump(row.session.sessionId, undefined, undefined, `Jumping to ${row.session.label}`);
      if (row.kind === "window") return void jump(row.session.sessionId, row.window.windowId);
      return void jump(row.session.sessionId, row.window.windowId, row.block.blockId);
    }
    if (input === "x" && row.kind !== "session") {
      const isSelf = (row.kind === "block" ? [row.block] : row.window.blocks).some((b) => b.blockId === rex.currentBlock());
      if (isSelf) return say("That's alto's own pane", "yellow");
      setConfirm({
        message: row.kind === "window" ? `Close tab "${windowName(row.window)}"?` : `Close pane "${blockName(row.block)}"?`,
        run: () => (row.kind === "window" ? rex.closeWindow(row.session.sessionId, row.window.windowId) : rex.closeBlock(row.session.sessionId, row.block.blockId)),
      });
      return setMode("confirm");
    }
  });

  const width = Math.max(60, columns - 2);
  const listHeight = Math.max(5, termRows - 9);
  const working = [...agents.values()].filter((a) => a.block?.status?.state === "working").length;
  const blocked = [...agents.values()].filter((a) => a.block?.status?.state === "blocked").length;
  const treeRow = tRows[treeCursor];

  return (
    <Box flexDirection="column" paddingX={1} height={termRows}>
      <Box>
        {(["issues", "sessions"] as const).map((t, i) => (
          <Text key={t} bold={tab === t} color={tab === t ? accent : "gray"} underline={tab === t}>
            {i + 1} {t === "issues" ? "Issues" : "Sessions"}
            {"   "}
          </Text>
        ))}
        <Box flexGrow={1} />
        {working > 0 && <Text color="yellow">{working} working  </Text>}
        {blocked > 0 && <Text color="magenta">{blocked} need you  </Text>}
        <Text bold>alto</Text>
      </Box>
      <Text dimColor>
        {tab === "issues"
          ? loading
            ? "Loading Linear…"
            : `${visibleIssues.length} issues${filter ? ` matching "${filter}"` : ""} · enter launch/focus · S split · o open in Linear · / filter`
          : `${tree.length} sessions · enter jump · x close`}
      </Text>
      <Box flexDirection="column" height={listHeight} marginTop={1}>
        {mode === "palette" ? (
          <Palette query={query} items={paletteMatches} cursor={paletteCursor} width={Math.min(width, 100)} />
        ) : tab === "issues" ? (
          <IssuesList rows={iRows} cursor={issueCursor} height={listHeight} width={width} agents={agents} />
        ) : (
          <SessionsTree rows={tRows} cursor={treeCursor} height={listHeight} width={width} />
        )}
      </Box>
      <Box borderStyle="single" borderLeft={false} borderRight={false} borderBottom={false} borderColor="gray" flexDirection="column">
        {tab === "issues" ? (
          <IssueFooter issue={selectedIssue} agent={selectedIssue && agents.get(selectedIssue.identifier)} />
        ) : treeRow ? (
          <Text color="gray">
            {treeRow.session.label}
            {treeRow.kind !== "session" ? ` › ${windowName(treeRow.window)}` : ""}
            {treeRow.kind === "block" && treeRow.block.status?.msg ? ` — ${treeRow.block.status.msg}` : ""}
          </Text>
        ) : (
          <Text dimColor>No Rex sessions</Text>
        )}
      </Box>
      <Box>
        {mode === "filter" ? (
          <Text>
            <Text color={accent}>/</Text>
            {filter}
            <Text inverse> </Text>
          </Text>
        ) : mode === "confirm" && confirm ? (
          <Text color="yellow">{confirm.message} y/n</Text>
        ) : flash ? (
          <Text color={flash.color}>{flash.text}</Text>
        ) : (
          <Text dimColor>g go to · p+1-9 session · tab switch view · r refresh · q quit · ctrl+0 (in Rex) back to alto</Text>
        )}
      </Box>
    </Box>
  );
}
