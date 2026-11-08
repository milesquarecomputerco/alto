import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { execa } from "execa";
import { type Config, projectFor } from "../config.ts";
import { fetchDoneSince, fetchIssues, isFinished, type Issue } from "../linear.ts";
import { closeFinishedAgents } from "../autoclose.ts";
import { fetchPRs } from "../github.ts";
import { captureIssue } from "../capture.ts";
import { type Brief, briefFacts, loadBrief, writeBrief } from "../brief.ts";
import { BriefView, briefLines } from "./BriefView.tsx";
import { fetchSeo } from "../seo.ts";
import { launch, resume, type LaunchMode } from "../launch.ts";
import * as rex from "../rex.ts";
import { readState } from "../state.ts";
import { backlogRows, IssueFooter, IssuesList, issueRows } from "./IssuesList.tsx";
import { filterItems, Palette, type PaletteItem } from "./Palette.tsx";
import { blockName, primaryBlock, windowName } from "../names.ts";
import { type IssueOf, linearRows, SESSIONS_BY, SessionsTree, type SessionsBy, statusRows, treeRows } from "./SessionsTree.tsx";
import { accent, type AgentInfo } from "./theme.tsx";
import { Header } from "./Header.tsx";
import { briefCutoff, type TodayData, type TodayRow, todayRows, todaySummary, TodayView } from "./TodayView.tsx";

type Tab = "issues" | "backlog" | "sessions" | "today";
const TABS: Tab[] = ["issues", "backlog", "sessions", "today"];
type Mode = "normal" | "palette" | "filter" | "capture" | "jump" | "confirm";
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
  const [sessionsBy, setSessionsBy] = useState<SessionsBy>("status");
  /** Sessions tab shows only panes running Claude Code. */
  const [claudeOnly, setClaudeOnly] = useState(false);
  /** Rex session label the Sessions tab is filtered to; null = all. */
  const [sessionFilter, setSessionFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [project, setProject] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [capturing, setCapturing] = useState(0);
  /** Issue IDs whose sub-issues are shown. */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [paletteCursor, setPaletteCursor] = useState(0);
  const [confirm, setConfirm] = useState<{ message: string; run: () => Promise<void> } | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState<TodayData | null>(null);
  const [todayCursor, setTodayCursor] = useState(1);
  const [todayView, setTodayView] = useState<"brief" | "list">("brief");
  const [brief, setBrief] = useState<Brief | null>(() => loadBrief());
  const [briefScroll, setBriefScroll] = useState(0);
  const writing = useRef(false);
  const [briefWriting, setBriefWriting] = useState(false);
  const busy = useRef(false);

  const say = useCallback((text: string, color = "gray") => setFlash({ text, color }), []);

  // The Linear poll needs the latest Rex view to close finished agents; refs avoid re-creating the interval.
  const agentsRef = useRef<Map<string, AgentInfo>>(new Map());
  const treeRef = useRef<rex.RexSession[]>([]);

  const refreshIssues = useCallback(async () => {
    try {
      const fresh = await fetchIssues();
      setIssues(fresh);
      if (config.autoCloseDone) {
        const closed = await closeFinishedAgents(agentsRef.current, treeRef.current, fresh).catch(() => []);
        if (closed.length) say(`Closed ${closed.join(", ")}: done in Linear (enter on it in Today to resume)`, "green");
      }
    } catch (e) {
      say((e as Error).message, "red");
    } finally {
      setLoading(false);
    }
  }, [say, config]);

  const refreshTree = useCallback(async () => {
    try {
      setTree(await rex.snapshot());
    } catch (e) {
      say(`Rex: ${(e as Error).message}`, "red");
    }
  }, [say]);

  /** Linear and GitHub fail independently: a gh error still leaves the Linear half of the brief. */
  const refreshToday = useCallback(async () => {
    const since = briefCutoff();
    const [done, prs] = await Promise.allSettled([fetchDoneSince(since), fetchPRs(config, since)]);
    if (done.status === "rejected") say(`Linear: ${(done.reason as Error).message}`, "red");
    if (prs.status === "rejected") say(`GitHub: ${(prs.reason as Error).message.split("\n")[0]}`, "red");
    setToday((prev) => ({
      done: done.status === "fulfilled" ? done.value : (prev?.done ?? []),
      open: prs.status === "fulfilled" ? prs.value.open : (prev?.open ?? []),
      merged: prs.status === "fulfilled" ? prs.value.merged : (prev?.merged ?? []),
    }));
  }, [config, say]);

  // Only polled while the Today tab is open; GitHub search has a tight rate limit.
  useEffect(() => {
    if (tab !== "today") return;
    void refreshToday();
    const t = setInterval(refreshToday, LINEAR_POLL_MS);
    return () => clearInterval(t);
  }, [tab, refreshToday]);

  useEffect(() => {
    void refreshIssues();
    void refreshTree();
    const a = setInterval(refreshTree, REX_POLL_MS);
    const b = setInterval(refreshIssues, LINEAR_POLL_MS);
    return () => (clearInterval(a), clearInterval(b));
  }, [refreshIssues, refreshTree]);

  const agents = useMemo(() => agentsByIssue(tree), [tree]);
  agentsRef.current = agents;
  treeRef.current = tree;
  // Display name per issue: the Rex session label from config ("Jazz Guide"), else Linear project or team.
  // Runs in the background: you can keep working, and several can be in flight.
  const capture = useCallback(
    async (text: string) => {
      setCapturing((n) => n + 1);
      say(`Creating issue: "${text}"…`, "cyan");
      try {
        const r = await captureIssue(text, config, project);
        say(r.duplicate ? `Already exists: ${r.id} ${r.title}` : `Created ${r.id} ${r.title}`, r.duplicate ? "yellow" : "green");
        void refreshIssues();
      } catch (e) {
        say((e as Error).message, "red");
      } finally {
        setCapturing((n) => n - 1);
      }
    },
    [config, project, say, refreshIssues],
  );

  const projectOf = useCallback((i: Issue) => projectFor(config, i.team, i.project)?.session ?? i.project ?? i.team, [config]);
  const tabIssues = useMemo(
    () => issues.filter((i) => (tab === "backlog" ? i.state.type === "backlog" : i.state.type !== "backlog")),
    [issues, tab],
  );
  // Chips for projects that have issues in this tab, in config order.
  const projects = useMemo(() => {
    const order = config.projects.map((p) => p.session);
    const names = [...new Set(tabIssues.map(projectOf))];
    return names.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  }, [tabIssues, projectOf, config]);
  const visibleIssues = useMemo(() => {
    const f = filter.toLowerCase();
    return tabIssues.filter(
      (i) => (!project || projectOf(i) === project) && (!f || [i, ...i.children].some((x) => `${x.identifier} ${x.title} ${projectOf(i)}`.toLowerCase().includes(f))),
    );
  }, [tabIssues, filter, project, projectOf]);
  const iRows = useMemo(() => (tab === "backlog" ? backlogRows : issueRows)(visibleIssues, expanded), [visibleIssues, tab, expanded]);
  const dRows = useMemo<TodayRow[]>(() => (today ? todayRows(issues, today, agents) : []), [issues, today, agents]);

  const rewriteBrief = useCallback(async () => {
    if (writing.current || !today) return;
    writing.current = true;
    setBriefWriting(true);
    try {
      setBrief(await writeBrief(briefFacts(issues, today, agents, projectOf, config, await fetchSeo(config)), config));
      setBriefScroll(0);
    } catch (e) {
      say((e as Error).message, "red");
    } finally {
      writing.current = false;
      setBriefWriting(false);
    }
  }, [today, issues, agents, projectOf, config, say]);

  // First visit of the day writes the brief once both Linear and GitHub data are in; after that it's cached.
  useEffect(() => {
    if (tab === "today" && !brief && today && issues.length && !writing.current) void rewriteBrief();
  }, [tab, brief, today, issues.length, rewriteBrief]);
  // Chips skip sessions that only hold alto itself (e.g. Command Center).
  const sessionLabels = useMemo(
    () => tree.filter((s) => s.windows.some((w) => w.blocks.some((b) => b.label !== "alto"))).map((s) => s.label),
    [tree],
  );
  // Pane → Linear issue: agent panes by launch record or label, resolved against open issues (and today's done ones).
  const issueOf = useMemo<IssueOf>(() => {
    const byId = new Map([...issues.flatMap((i) => [i, ...i.children]), ...(today?.done ?? [])].map((i) => [i.identifier, i]));
    const byBlock = new Map([...agents].flatMap(([identifier, a]) => (a.block ? [[a.block.blockId, identifier] as const] : [])));
    return (b) => {
      const identifier = b && byBlock.get(b.blockId);
      return identifier ? { identifier, issue: byId.get(identifier) } : undefined;
    };
  }, [issues, today, agents]);
  const tRows = useMemo(() => {
    const sessions = sessionFilter ? tree.filter((s) => s.label === sessionFilter) : tree;
    if (sessionsBy === "linear") return linearRows(sessions, issueOf, claudeOnly);
    return (sessionsBy === "status" ? statusRows : treeRows)(sessions, claudeOnly);
  }, [tree, sessionsBy, sessionFilter, issueOf, claudeOnly]);

  // Keep cursors in range and off group headers as data changes.
  useEffect(() => {
    setIssueCursor((c) => {
      const clamped = Math.min(c, iRows.length - 1);
      return iRows[clamped]?.kind === "group" ? Math.min(clamped + 1, iRows.length - 1) : Math.max(0, clamped);
    });
  }, [iRows]);
  useEffect(
    () =>
      setTodayCursor((c) => {
        const clamped = Math.max(0, Math.min(c, dRows.length - 1));
        return dRows[clamped]?.kind === "group" ? Math.min(clamped + 1, dRows.length - 1) : clamped;
      }),
    [dRows],
  );
  useEffect(
    () =>
      setTreeCursor((c) => {
        const clamped = Math.max(0, Math.min(c, tRows.length - 1));
        return tRows[clamped]?.kind === "group" ? Math.min(clamped + 1, tRows.length - 1) : clamped;
      }),
    [tRows],
  );

  const selectedRow = iRows[issueCursor]?.kind === "issue" ? (iRows[issueCursor] as { issue: Issue; parent?: Issue }) : undefined;
  const selectedIssue = selectedRow?.issue;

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
    if (agent?.sessionId) return jump(agent.sessionId, agent.windowId, agent.block?.blockId, `Focusing ${issue.identifier}`);
    // A finished issue reopens its old conversation rather than starting over (and moving it back to In Progress).
    if (isFinished(issue.state.type)) return run(`Resuming ${issue.identifier}`, async () => (await resume(issue, config, mode)).warning);
    return run(`Launching ${issue.identifier}`, async () => (await launch(issue, config, mode)).warning);
  };

  const paletteItems = useMemo<PaletteItem[]>(
    () => [
      ...tree.map((s) => ({ key: s.sessionId, label: s.label, detail: "session", run: () => jump(s.sessionId) })),
      ...tree.flatMap((s) =>
        s.windows.map((w) => ({ key: w.windowId, label: windowName(w), detail: `tab · ${s.label}`, run: () => jump(s.sessionId, w.windowId) })),
      ),
      ...issues.flatMap((i) => [i, ...i.children]).map((i) => ({ key: i.id, label: `${i.identifier} ${i.title}`, detail: i.state.name, run: () => void openIssue(i, "tab") })),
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

  const switchTab = (t: Tab) => {
    if (t === tab) return;
    setTab(t);
    setIssueCursor(1);
  };

  /** null (All) → each project → back to All. */
  const cycleProject = (delta: number) => {
    const options = [null, ...projects];
    const i = options.indexOf(project);
    setProject(options[(i + delta + options.length) % options.length]!);
    setIssueCursor(1);
  };

  /** On a parent: show/hide its sub-issues. On a sub-issue: collapse and move back to the parent. */
  const toggleExpanded = () => {
    if (!selectedRow) return;
    const parent = selectedRow.parent ?? selectedRow.issue;
    if (!parent.children.length) return;
    const opening = !expanded.has(parent.id);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (opening) next.add(parent.id);
      else next.delete(parent.id);
      return next;
    });
    if (selectedRow.parent) setIssueCursor(iRows.findIndex((r) => r.kind === "issue" && !r.parent && r.issue.id === parent.id));
  };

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

    if (mode === "capture") {
      if (key.escape) return (setNote(""), setMode("normal"));
      if (key.return) {
        const text = note.trim();
        setNote("");
        setMode("normal");
        if (text) void capture(text);
        return;
      }
      if (key.backspace || key.delete) return setNote((q) => q.slice(0, -1));
      if (input && !key.ctrl && !key.meta) setNote((q) => q + input);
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
    if (input === "n") return setMode("capture");
    if (["1", "2", "3", "4"].includes(input)) return switchTab(TABS[Number(input) - 1]!);
    if (key.tab) return switchTab(TABS[(TABS.indexOf(tab) + (key.shift ? TABS.length - 1 : 1)) % TABS.length]!);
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
      if (tab === "today") void refreshToday();
      return;
    }

    const down = key.downArrow || input === "j";
    const up = key.upArrow || input === "k";

    if (tab === "today") {
      const moveToday = (delta: number) =>
        setTodayCursor((c) => {
          let n = c;
          do n += delta;
          while (n >= 0 && n < dRows.length && dRows[n]!.kind === "group");
          return n < 0 || n >= dRows.length ? c : n;
        });
      if (key.leftArrow || key.rightArrow || input === "h" || input === "l") return setTodayView((v) => (v === "brief" ? "list" : "brief"));
      if (input === "R") return void rewriteBrief();
      if (todayView === "brief") {
        if (down) return setBriefScroll((s) => s + 1);
        if (up) return setBriefScroll((s) => Math.max(0, s - 1));
        return;
      }
      if (down) return moveToday(1);
      if (up) return moveToday(-1);
      const row = dRows[todayCursor];
      if (!row || row.kind === "group") return;
      const url = row.kind === "issue" ? row.issue.url : row.pr.url;
      if (input === "o" || (key.return && row.kind === "pr")) return void execa("open", [url]);
      if (row.kind === "issue" && key.return) return void openIssue(row.issue, "tab");
      if (row.kind === "issue" && input === "S") return void openIssue(row.issue, "split");
      return;
    }

    if (tab !== "sessions") {
      if (down) return moveIssue(1);
      if (up) return moveIssue(-1);
      if (key.leftArrow || key.rightArrow || input === "h" || input === "l") return cycleProject(key.leftArrow || input === "h" ? -1 : 1);
      if (input === "/") return setMode("filter");
      if (key.escape && filter) return setFilter("");
      if (!selectedIssue) return;
      if (key.return) return void openIssue(selectedIssue, "tab");
      if (input === "S") return void openIssue(selectedIssue, "split");
      if (input === " " || input === "e") return toggleExpanded();
      if (input === "o") return void execa("open", [selectedIssue.url]);
      if (input === "O") {
        const pr = selectedIssue.prUrls[0];
        return pr ? void execa("open", [pr]) : say(`${selectedIssue.identifier} has no linked PR`, "yellow");
      }
      return;
    }

    const row = tRows[treeCursor];
    const moveTree = (delta: number) =>
      setTreeCursor((c) => {
        let n = c;
        do n += delta;
        while (n >= 0 && n < tRows.length && tRows[n]!.kind === "group");
        return n < 0 || n >= tRows.length ? c : n;
      });
    if (down) return moveTree(1);
    if (up) return moveTree(-1);
    if (input === "s") return setSessionsBy((b) => SESSIONS_BY[(SESSIONS_BY.indexOf(b) + 1) % SESSIONS_BY.length]!);
    if (input === "c") return setClaudeOnly((c) => !c);
    if (key.leftArrow || key.rightArrow || input === "h" || input === "l") {
      const options = [null, ...sessionLabels];
      const i = Math.max(0, options.indexOf(sessionFilter));
      setSessionFilter(options[(i + (key.leftArrow || input === "h" ? -1 : 1) + options.length) % options.length]!);
      return setTreeCursor(0);
    }
    if (!row || row.kind === "group") return;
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
  const listHeight = Math.max(5, termRows - 12);
  const working = [...agents.values()].filter((a) => a.block?.status?.state === "working").length;
  const blocked = [...agents.values()].filter((a) => a.block?.status?.state === "blocked").length;
  const treeRow = tRows[treeCursor];

  return (
    <Box flexDirection="column" paddingX={1} height={termRows}>
      <Header
        tabs={TABS.map((t) => ({ id: t, label: t[0]!.toUpperCase() + t.slice(1) }))}
        tab={tab}
        width={width}
        right={
          <>
            {working > 0 && <Text color="yellow">● {working} working  </Text>}
            {blocked > 0 && <Text color="magenta">◆ {blocked} need you  </Text>}
            {capturing > 0 && <Text color="cyan">+ {capturing} creating  </Text>}
            <Text bold>alto</Text>
          </>
        }
        chips={tab === "today" ? ["Brief", "List"] : tab === "sessions" ? ["All", ...sessionLabels] : ["All", ...projects]}
        chip={tab === "today" ? (todayView === "brief" ? "Brief" : "List") : tab === "sessions" ? (sessionFilter ?? "All") : (project ?? "All")}
        chipsRight={
          tab === "sessions" && (
            <Text dimColor>
              {claudeOnly && <Text color="gray">Claude only · c  </Text>}
              by <Text color="gray">{sessionsBy}</Text> · s
            </Text>
          )
        }
        hint={
          tab === "today"
            ? todayView === "brief"
              ? briefWriting
                ? "Writing today's brief…"
                : brief
                  ? `written ${brief.writtenAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · j/k scroll · R rewrite · ←→ list`
                  : "Gathering Linear + GitHub…"
              : today
                ? `${todaySummary(dRows)} · enter launch/focus or open PR · o open · ←→ brief`
                : "Loading…"
            : tab === "sessions"
            ? `${sessionFilter ?? `${tree.length} sessions`} · ←→ session · s group by status/linear/session · c Claude only · enter jump · x close`
            : loading
              ? "Loading Linear…"
              : `${visibleIssues.length} issues${filter ? ` matching "${filter}"` : ""} · ←→ project · space sub-issues · enter launch/focus · S split · o open · O open PR · / filter`
        }
      />
      <Box flexDirection="column" height={listHeight} marginTop={1}>
        {mode === "palette" ? (
          <Palette query={query} items={paletteMatches} cursor={paletteCursor} width={Math.min(width, 100)} />
        ) : tab === "today" && todayView === "brief" ? (
          <BriefView
            lines={brief ? briefLines(brief.text, width - 4) : []}
            offset={briefScroll}
            height={listHeight}
            status={briefWriting ? "Writing today's brief… (about a minute; cached for the day)" : "Gathering Linear + GitHub…"}
          />
        ) : tab === "today" ? (
          <TodayView rows={dRows} cursor={todayCursor} height={listHeight} width={width} agents={agents} projectOf={projectOf} />
        ) : tab !== "sessions" ? (
          <IssuesList rows={iRows} cursor={issueCursor} height={listHeight} width={width} agents={agents} projectOf={projectOf} showProject={!project} expanded={expanded} icons={config.groupIcons} />
        ) : (
          <SessionsTree rows={tRows} cursor={treeCursor} height={listHeight} width={width} showSession={!sessionFilter} issueOf={issueOf} icons={config.groupIcons} />
        )}
      </Box>
      <Box borderStyle="single" borderLeft={false} borderRight={false} borderBottom={false} borderColor="gray" flexDirection="column">
        {tab === "today" ? (
          (() => {
            const row = dRows[todayCursor];
            if (row?.kind === "issue")
              return <IssueFooter issue={row.issue} agent={agents.get(row.issue.identifier)} project={projectOf(row.issue)} />;
            if (row?.kind === "pr")
              return (
                <Box flexDirection="column">
                  <Text bold>{row.pr.title}</Text>
                  <Text color="gray">
                    {row.pr.repo}#{row.pr.number}
                    {row.pr.issue ? ` · ${row.pr.issue}` : ""} · {row.note.text}
                  </Text>
                  <Text color="gray">{row.pr.url}</Text>
                </Box>
              );
            return <Text dimColor>Nothing selected</Text>;
          })()
        ) : tab !== "sessions" ? (
          <IssueFooter issue={selectedIssue} agent={selectedIssue && agents.get(selectedIssue.identifier)} project={selectedIssue && projectOf(selectedIssue)} />
        ) : treeRow && treeRow.kind !== "group" ? (
          <Text color="gray">
            {treeRow.session.label}
            {treeRow.kind !== "session" ? ` › ${windowName(treeRow.window)}` : ""}
            {(() => {
              const b = treeRow.kind === "block" ? treeRow.block : treeRow.kind === "window" ? primaryBlock(treeRow.window) : undefined;
              return b?.status?.msg ? ` — ${b.status.msg}` : "";
            })()}
          </Text>
        ) : (
          <Text dimColor>No Rex sessions</Text>
        )}
      </Box>
      <Box>
        {mode === "capture" ? (
          <Text>
            <Text color={accent}>+ new issue{project ? ` (${project})` : ""} › </Text>
            {note}
            <Text inverse> </Text>
            <Text dimColor>  enter create · esc cancel</Text>
          </Text>
        ) : mode === "filter" ? (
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
          <Text dimColor>g go to · p+1-9 session · 1-4 / tab switch view · n new issue · r refresh · q quit · cmd+p back to alto</Text>
        )}
      </Box>
    </Box>
  );
}
