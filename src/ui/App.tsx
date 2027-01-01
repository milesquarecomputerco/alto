import { existsSync } from "node:fs";
import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "../open.ts";
import { homedir } from "node:os";
import { basename } from "node:path";
import { AGENTS, claudeBin, CONFIG_PATH, type Config, type IssuesScope, configuredProjects, findBin, projectFor, resolveClaude, saveConfig, watchConfig } from "../config.ts";
import { addNewProject, cleanPath, myRepo, newProjectFolder, slugOf, titled, usualTeam } from "../newproject.ts";
import { browseAll, cloneRepo, cloneTarget, completePath, fetchSetupData, findPlaces, isRepo, groupByTeam, type Pick, pickKey, pickLabel, recommend, type SetupData, suggestRepo, teamTotals } from "../init.ts";
import { type AddProject, AddProjectModal, canToggleGithub, cloneableRepo, folderPlan, wantsGithub } from "./AddProjectModal.tsx";
import { assignToMe, BACKLOG_SCOPES, type BacklogScope, backlogSources, type CycleData, fetchBacklog, fetchCycle, fetchDoneSince, fetchIssueDetail, fetchIssues, fetchIssuesById, fetchProjects, fetchTeamStates, isFinished, type Issue, type IssueState, linearReviewUrl, openIds, type Project, setIssueProject, setIssueState, viaMcp } from "../linear.ts";
import { agentsByIssue } from "../agents.ts";
import { closeAgentPane, closeFinishedAgents, closeFinishedNow } from "../autoclose.ts";
import { pendingConflicts, runConflictFixes, sendConflictFix } from "../autofix.ts";
import { openNewReviews, seedOpenedReviews } from "../autoreview.ts";
import { type DevServer, devServerFor, fetchDevServers } from "../devservers.ts";
import { cleanupWorktrees, closeIssue, closePrompt, issueWorktrees, removeStaleWorktree, removeWorktrees, type StaleWorktree } from "../cleanup.ts";
import { fetchIssuePRs, fetchPRs, mergePRs, type PR, prLabel, repoProjects, withPRs } from "../github.ts";
import { scanUsage } from "../usage.ts";
import { takeNotice } from "../telemetry.ts";
import { fromSource, refreshLatest, updateNotice } from "../update.ts";
import { buildStats, issueFinder, type Metric, RANGES, rangeStart, type StatsInput, type StatsRange } from "../stats.ts";
import { METRICS, type StatsGroup, StatsFooter, statsRows, StatsView } from "./StatsView.tsx";
import { openCaptain } from "../captain.ts";
import { captureIssues, feedbackContext } from "../capture.ts";
import { FEEDBACK_URL, feedbackEndpoint, sendFeedback } from "../feedback.ts";
import { type Brief, briefFacts, loadBrief, writeBrief } from "../brief.ts";
import { BriefView, briefLines } from "./BriefView.tsx";
import { detailMarkdown } from "./IssueDetail.ts";
import { runBriefCommands } from "../brief-commands.ts";
import { catchUp, type Counts, countFacts, countsLine, factsFor, factsHash, factsText, type LogEntry, loadLog, paceFor, type Period, type PeriodKind, periodOf, shiftPeriod, writeLog } from "../log.ts";
import { claudeSessionFor, issueLand, launch, noPrMessage, projectForIssue, resume, type LaunchMode } from "../launch.ts";
import { agentBusy, landIssue, landQuestion, LandConflict, planLand } from "../land.ts";
import * as rex from "../rex.ts";
import { pausedIssues, readState, setPaused, syncStatuses } from "../state.ts";
import { backlogRows, cycleLabel, cycleRows, IssueFooter, issueColumns, IssuesList, issueRows, pausedRows, subIssuesOnly } from "./IssuesList.tsx";
import { filterItems, Palette, type PaletteItem } from "./Palette.tsx";
import { blockName, isClaude, primaryBlock, windowName } from "../names.ts";
import { type IssueOf, linearRows, pausedTreeRows, SESSIONS_BY, SessionsTree, type SessionsBy, staleRows, statusRows, treeRows } from "./SessionsTree.tsx";
import { accent, type AgentInfo, COMPACT_W, muted } from "./theme.tsx";
import { Header } from "./Header.tsx";
import { KeysOverlay, keysMaxScroll } from "./KeysOverlay.tsx";
import { CaptureModal, type Draft, dropMention, editDraft, emptyDraft, type FeedbackDraft, mentionAt } from "./CaptureModal.tsx";
import { BROWSER_SPLITS, LAND_MODES, PR_TARGETS, SettingsFooter, settingsRows, SettingsView } from "./SettingsView.tsx";
import { briefCutoff, type TodayData, type TodayRow, todayRows, todaySummary, TodayView } from "./TodayView.tsx";

type Tab = "issues" | "backlog" | "sessions" | "today" | "log" | "stats" | "settings";
const TABS: Tab[] = ["issues", "backlog", "sessions", "today", "log", "stats", "settings"];
const LOG_KINDS: PeriodKind[] = ["day", "week", "month"];
type Mode = "normal" | "palette" | "filter" | "capture" | "jump" | "confirm" | "keys" | "detail" | "add" | "setting";
type Flash = { text: string; color: string };
const draftOf = (text: string): Draft => ({ text, caret: text.length });

const REX_POLL_MS = 3_000;
const REX_FAILS_BEFORE_WARN = 3;
/** Network errors on the Linear and GitHub polls: the first one after the Mac wakes is usually Wi-Fi still reconnecting. */
const NET_FAILS_BEFORE_WARN = 2;
const NETWORK_ERROR = /fetch failed|error connecting|timed? ?out|ENOTFOUND|EAI_AGAIN|ECONN|ENETUNREACH|EHOSTUNREACH|socket hang up|network/i;
const isNetworkError = (e: Error) => NETWORK_ERROR.test(`${e.message} ${(e.cause as { code?: string } | undefined)?.code ?? ""}`);
const LINEAR_POLL_MS = 60_000;
/** Between full polls, check just the open agents' issues so a merge closes its agent in seconds. MCP costs a call per agent. */
const AGENT_CHECK_MS = 10_000;
const AGENT_CHECK_MCP_MS = 30_000;
/** Worktree cleanup runs git and gh per finished issue, so it rides every 5th Linear poll. */
const CLEANUP_MS = 5 * 60_000;
/** linctl probes every stack's health per call, so poll less often than Rex. */
const DEV_POLL_MS = 15_000;

/** `launch`: an issue to launch once issues first load (setup's "Start your first agent"). */
/** `onUpgrade`: `U` on the new-version notice; the caller runs npm once alto has closed. */
export function App({ config: initialConfig, launch: firstLaunch, onUpgrade }: { config: Config; launch?: string; onUpgrade?: () => void }) {
  /** State so the Settings tab applies changes without a restart. */
  const [config, setConfig] = useState(initialConfig);
  const configRef = useRef(config);
  configRef.current = config;
  /** What's wrong with config.json as edited outside alto; the last good config stays in use until it's fixed. */
  const [configError, setConfigError] = useState<string | null>(null);
  const [settingsCursor, setSettingsCursor] = useState(0);
  /** A Settings text row being edited (mode "setting"). */
  const [settingEdit, setSettingEdit] = useState<Draft | null>(null);
  const { exit } = useApp();
  const { columns, rows: termRows } = useWindowSize();
  const [tab, setTab] = useState<Tab>("issues");
  const [mode, setMode] = useState<Mode>("normal");
  // From the cache, so launch never waits on npm; the hourly tick refetches at most once a day.
  const [update, setUpdate] = useState(() => updateNotice());
  // Telemetry's one-time notice, for this session only.
  const [telemetryNotice] = useState(takeNotice);
  const [keysScroll, setKeysScroll] = useState(0);
  const [keysQuery, setKeysQuery] = useState("");
  const [keysTyping, setKeysTyping] = useState(false);
  /** The issue shown by `i`; `text` is null while its description and comments load. */
  const [detail, setDetail] = useState<{ issue: Issue; text: string | null; error?: string } | null>(null);
  const [detailScroll, setDetailScroll] = useState(0);
  /** As Linear returned them; `issues` adds PRs from gh to the ones with none linked. */
  const [linearIssues, setLinearIssues] = useState<Issue[]>([]);
  const [myPRs, setMyPRs] = useState<PR[]>([]);
  const issues = useMemo(() => withPRs(linearIssues, myPRs), [linearIssues, myPRs]);
  /** Whose backlog the Backlog tab lists; starts at the Settings default, `v` changes it for the session. */
  const [backlogScope, setBacklogScope] = useState<BacklogScope>(config.backlogScope);
  /** Backlog's own fetch, tagged with its scope so a switch doesn't briefly show the old scope's issues. */
  const [backlog, setBacklog] = useState<{ scope: BacklogScope; issues: Issue[] } | null>(null);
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
  const [note, setNote] = useState<Draft>(emptyDraft);
  /** Project session the note is filed under; null lets Claude infer it. Starts at the project filter. */
  const [captureTarget, setCaptureTarget] = useState<string | null>(null);
  /** Highlighted project in the `@` menu. */
  const [mentionCursor, setMentionCursor] = useState(0);
  const [capturing, setCapturing] = useState(0);
  /** Quick capture launches the new issues in the background once created; `tab` flips it per note. */
  const [captureStart, setCaptureStart] = useState(config.captureAutoStart);
  /** The capture modal is the Feedback variant (`f`): locked target, this context sent with the note. */
  const [feedback, setFeedback] = useState<FeedbackDraft | null>(null);
  /** Last note that failed to file; `n` (or `f`, for feedback) reopens it to retry. */
  const [failedCapture, setFailedCapture] = useState<{ text: string; target: string | null; start: boolean; feedback?: FeedbackDraft } | null>(null);
  /** Issue IDs whose sub-issues are shown. */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  /** Paused issue IDs (state.json): their panes are closed and they sit in a Paused section until resumed. */
  const [paused, setPausedIds] = useState<Set<string>>(() => pausedIssues());
  /** Issues and Backlog list my open sub-issues in place of their parents; F flips it. */
  const [subsOnly, setSubsOnly] = useState(config.subIssuesOnly);
  /** Whose issues the Issues tab lists; starts on Settings' default, `v` switches it for this session. */
  const [issuesScope, setIssuesScope] = useState<IssuesScope>(config.issuesScope);
  /** The configured teams' active cycles and their issues; null until the first fetch. */
  const [cycle, setCycle] = useState<CycleData | null>(null);
  /** Paused sections start collapsed; Z shows them. */
  const [showPaused, setShowPaused] = useState(false);
  /** Issue identifiers marked with x; enter/S launches all of them. */
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [paletteCursor, setPaletteCursor] = useState(0);
  /** Set while the palette is a picker (P project, s status); null = go-to palette. */
  const [pick, setPick] = useState<{ prompt: string; items: PaletteItem[]; create?: (query: string) => PaletteItem[] } | null>(null);
  /** The project being added (Settings `a`, palette): its repo and session, after the palette picked it. */
  const [adding, setAdding] = useState<AddProject | null>(null);
  /**
   * `label` is the progress text once confirmed; `run` may return a message to flash instead of "<label> ✓".
   * `onYes` replaces both, for a confirm that starts its own runs (assign, then launch).
   */
  const [confirm, setConfirm] = useState<{ message: string; label: string; run: () => Promise<string | void>; onYes?: () => void } | null>(null);
  /** Worktrees cleanup kept (unmerged or uncommitted work), listed at the bottom of Sessions. */
  const [stale, setStale] = useState<StaleWorktree[]>([]);
  const [devServers, setDevServers] = useState<DevServer[]>([]);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState<TodayData | null>(null);
  const [todayCursor, setTodayCursor] = useState(1);
  /** Null until you switch views or use the list: then Today shows the list until the brief is written. */
  const [todayChoice, setTodayView] = useState<"brief" | "list" | null>(null);
  const [brief, setBrief] = useState<Brief | null>(() => loadBrief());
  // The brief is written from every project, so demo mode shows only the list.
  const todayView = config.demoMode ? "list" : (todayChoice ?? (brief ? "brief" : "list"));
  const [briefScroll, setBriefScroll] = useState(0);
  const writing = useRef(false);
  const [briefWriting, setBriefWriting] = useState(false);
  const busy = useRef(false);
  // A week by default: the chart needs more than one day.
  const [statsRange, setStatsRange] = useState<StatsRange>("7d");
  const [statsMetric, setStatsMetric] = useState<Metric>("tokens");
  const [statsGroup, setStatsGroup] = useState<StatsGroup>("issue");
  const [statsChart, setStatsChart] = useState(true);
  /** Tagged with the range it was fetched for, so a wider range doesn't briefly show a narrower one's numbers. */
  const [statsData, setStatsData] = useState<{ range: StatsRange; input: StatsInput } | null>(null);
  const [statsCursor, setStatsCursor] = useState(0);
  const [logPeriod, setLogPeriod] = useState<Period>(() => periodOf("day"));
  const [logEntry, setLogEntry] = useState<LogEntry | null>(null);
  /** Facts changed since the shown log was written (e.g. today, still going). */
  const [logStale, setLogStale] = useState(false);
  const [logCounts, setLogCounts] = useState<Counts | null>(null);
  const [logStatus, setLogStatus] = useState("");
  const [logScroll, setLogScroll] = useState(0);
  /** Periods with a write in flight; navigation stays free and a second write of the same period is skipped. */
  const logWriting = useRef(new Set<string>());
  const shownPeriod = useRef(logPeriod.key);
  shownPeriod.current = logPeriod.key;
  /** Background catch-up; the brief waits on it so it can read yesterday's log. */
  const catchingUp = useRef<Promise<unknown>>(Promise.resolve());
  const caughtUpDay = useRef("");

  const say = useCallback((text: string, color = muted) => setFlash({ text, color }), []);

  // config.json edited outside alto (by hand, an agent, a dotfiles pull) applies without a restart.
  useEffect(
    () =>
      watchConfig((read) => {
        if ("errors" in read) {
          const [first, ...rest] = read.errors;
          return setConfigError(`${first}${rest.length ? ` (+${rest.length} more)` : ""}`);
        }
        setConfigError(null);
        const prev = configRef.current;
        const next = read.config;
        // alto's own saves land here too, already applied.
        if (JSON.stringify(next) === JSON.stringify(prev)) return;
        // A changed default applies now, like a change in Settings.
        if (next.backlogScope !== prev.backlogScope) setBacklogScope(next.backlogScope);
        if (next.issuesScope !== prev.issuesScope) setIssuesScope(next.issuesScope);
        if (next.subIssuesOnly !== prev.subIssuesOnly) setSubsOnly(next.subIssuesOnly);
        // Keep the projects list when it didn't change: repo lookups and polls are keyed on it.
        setConfig(JSON.stringify(next.projects) === JSON.stringify(prev.projects) ? { ...next, projects: prev.projects } : next);
        say("Reloaded config.json", "green");
      }),
    [say],
  );

  // Background polls fail transiently, e.g. right after the Mac wakes. Each source reports as "<source>: <error>"
  // only after `minFails` straight failures (network errors) and clears its own report once a poll succeeds.
  const pollFails = useRef(new Map<string, number>());
  const pollFailed = useCallback(
    (source: string, e: Error, minFails = isNetworkError(e) ? NET_FAILS_BEFORE_WARN : 1) => {
      const n = (pollFails.current.get(source) ?? 0) + 1;
      pollFails.current.set(source, n);
      // MCP errors already read "Linear: …".
      if (n >= minFails) say(`${source}: ${e.message.split("\n")[0]!.replace(`${source}: `, "")}`, "red");
    },
    [say],
  );
  const pollOk = useCallback((source: string) => {
    if (!pollFails.current.delete(source)) return;
    setFlash((f) => (f?.text.startsWith(`${source}: `) ? null : f));
  }, []);

  // The Linear poll needs the latest Rex view to close finished agents; refs avoid re-creating the interval.
  const agentsRef = useRef<Map<string, AgentInfo>>(new Map());
  const treeRef = useRef<rex.RexSession[]>([]);
  const lastCleanup = useRef(0);
  const lastPRs = useRef<PR[]>([]);
  /** The full poll and the fast agent check both auto-close; only one runs at a time so a pane isn't closed twice. */
  const closing = useRef(false);
  const autoClose = useCallback(
    async (check: () => Promise<string[]>) => {
      if (closing.current) return [];
      closing.current = true;
      try {
        const closed = await check().catch(() => []);
        if (closed.length) say(`Closed ${closed.join(", ")}: done in Linear (enter on it in Today to resume)`, "green");
        return closed;
      } finally {
        closing.current = false;
      }
    },
    [say],
  );
  /** "ID: reason" for worktrees kept last time, so the same notice isn't repeated every run. */
  const keptNotices = useRef(new Set<string>());

  const runCatchUp = useCallback(() => {
    const today = new Date().toDateString();
    if (!config.autoLog || caughtUpDay.current === today) return;
    caughtUpDay.current = today;
    const warn = (m: string) => say(m, "red");
    const done = (written: Period[]) => written.length && say(`Wrote log: ${written.map((p) => p.label).join(", ")}`, "green");
    const failed = (e: Error) => say(`Log: ${e.message}`, "red");
    // Yesterday first: the brief waits on it. Rollups follow in the background.
    const day = catchUp(config, ["day"], warn).then(done, failed);
    catchingUp.current = day;
    void day.then(() => catchUp(config, ["week", "month"], warn).then(done, failed));
  }, [config, say]);

  const fixingConflicts = useRef(false);
  /**
   * Sends agents to fix my open PRs' merge conflicts (autoFixConflicts), in the background. Waits for the Rex tree,
   * which says which agents are open, and for any launch in progress: parallel launches can race to create the same Rex session.
   */
  const autoFixConflicts = useCallback(
    async (issues: Issue[], open: PR[]) => {
      if (fixingConflicts.current || !treeRef.current.length) return;
      fixingConflicts.current = true;
      try {
        const fixes = pendingConflicts(open, issues, agentsRef.current, pausedIssues());
        if (!fixes.length) return;
        while (busy.current) await new Promise((r) => setTimeout(r, 500));
        busy.current = true;
        let result: Awaited<ReturnType<typeof runConflictFixes>>;
        try {
          say(`Merge conflicts on ${fixes.map((f) => f.issue.identifier).join(", ")}: sending agents to fix…`, "cyan");
          result = await runConflictFixes(fixes, config);
        } finally {
          busy.current = false;
        }
        const { sent, failed } = result;
        say(
          [sent.length && `Sent ${sent.join(", ")} to fix merge conflicts`, failed.length && `couldn't send ${failed.join(", ")}`].filter(Boolean).join(" · "),
          failed.length ? "yellow" : "green",
        );
      } finally {
        fixingConflicts.current = false;
      }
    },
    [config, say],
  );

  const tabRef = useRef(tab);
  tabRef.current = tab;
  const scopeRef = useRef(backlogScope);
  scopeRef.current = backlogScope;
  /** Fetched only while Backlog is open: one query per configured team/project, paged. */
  const refreshBacklog = useCallback(async () => {
    const scope = backlogScope;
    try {
      const list = await fetchBacklog(scope, backlogSources(config.projects));
      // Dropped if `v` moved on while it loaded.
      if (scopeRef.current === scope) setBacklog({ scope, issues: list });
      pollOk("Linear");
    } catch (e) {
      pollFailed("Linear", e as Error);
    }
  }, [config.projects, backlogScope, pollOk, pollFailed]);
  const refreshBacklogRef = useRef(refreshBacklog);
  refreshBacklogRef.current = refreshBacklog;

  useEffect(() => {
    if (tab !== "backlog") return;
    void refreshBacklog();
    const t = setInterval(refreshBacklog, LINEAR_POLL_MS);
    return () => clearInterval(t);
  }, [tab, refreshBacklog]);

  /** Returns the fetched issues, or undefined if the fetch failed. */
  const refreshIssues = useCallback(async (): Promise<Issue[] | undefined> => {
    runCatchUp();
    let fresh: Issue[] | undefined;
    try {
      // gh takes seconds where Linear takes a fraction of one: show the issues with the last PRs and fill in the new ones
      // when they come. A gh failure keeps the last good list.
      const gh = fetchIssuePRs(config).then(
        (prs) => (setMyPRs((lastPRs.current = prs)), prs),
        () => undefined,
      );
      const linear = await fetchIssues();
      setLinearIssues(linear);
      fresh = withPRs(linear, lastPRs.current);
      // A launch or move refetches through here: Backlog and the cycle follow so a taken issue shows as mine now.
      if (tabRef.current === "backlog") void refreshBacklogRef.current();
      if (tabRef.current === "issues" && issuesScopeRef.current === "cycle") void refreshCycleRef.current();
      pollOk("Linear");
      syncStatuses(new Map(fresh.flatMap((i) => [i, ...i.children]).map((i) => [i.identifier, { name: i.state.name, color: i.state.color }])));
      // A paused issue that left the open list (done, canceled) has nothing to come back to.
      const open = openIds(fresh);
      const gone = [...pausedIssues()].filter((id) => !open.has(id));
      if (gone.length) (setPaused(gone, false), setPausedIds(pausedIssues()));
      const list = fresh;
      if (config.autoCloseDone) await autoClose(() => closeFinishedAgents(config, agentsRef.current, treeRef.current, list));
      void gh.then(async (prs) => {
        const list = withPRs(linear, lastPRs.current);
        if (prs && config.autoFixConflicts) void autoFixConflicts(list, prs.filter((p) => !p.mergedAt));
        if (!config.autoOpenReview) return;
        const { opened, skipped } = await openNewReviews(agentsRef.current, list, treeRef.current, config.zoomBrowser).catch(() => ({ opened: [], skipped: [] }));
        if (opened.length || skipped.length) {
          say(
            [opened.length && `Opened PR review beside ${opened.join(", ")}`, skipped.length && `couldn't open PR review for ${skipped.join(", ")}`].filter(Boolean).join(" · "),
            skipped.length ? "yellow" : "green",
          );
        }
      });
      // Wait for the Rex tree to load: an empty tree would hide panes still open in a worktree.
      if (config.cleanWorktrees && treeRef.current.length && Date.now() - lastCleanup.current > CLEANUP_MS) {
        lastCleanup.current = Date.now();
        const result = await cleanupWorktrees(treeRef.current, config).catch(() => null);
        const { removed, kept } = result ?? { removed: [], kept: [] };
        if (result) setStale(result.stale);
        const fresh = kept.map((k) => `${k.issue}: ${k.reason}`);
        const news = fresh.filter((n) => !keptNotices.current.has(n));
        keptNotices.current = new Set(fresh);
        if (removed.length) say(`Removed worktrees for ${removed.join(", ")} (merged or idle)`, "green");
        else if (news.length) say(`Kept worktree ${news.join("; ")}`, "yellow");
      }
    } catch (e) {
      pollFailed("Linear", e as Error);
    } finally {
      setLoading(false);
    }
    return fresh;
  }, [config, runCatchUp, autoClose, autoFixConflicts, pollOk, pollFailed, say]);

  // Rex can stall for a poll or two (e.g. right after the Mac wakes): skip overlapping polls.
  const treeInFlight = useRef(false);
  const refreshTree = useCallback(async () => {
    if (treeInFlight.current) return;
    treeInFlight.current = true;
    try {
      setTree(await rex.snapshot());
      // `alto pause`/`resume` from the CLI change state.json behind this screen's back.
      const fresh = pausedIssues();
      setPausedIds((prev) => (prev.size === fresh.size && [...fresh].every((id) => prev.has(id)) ? prev : fresh));
      pollOk("Rex");
    } catch (e) {
      pollFailed("Rex", e as Error, REX_FAILS_BEFORE_WARN);
    } finally {
      treeInFlight.current = false;
    }
  }, [pollOk, pollFailed]);

  // Every configured team; fetchCycle drops the ones without an active cycle.
  const cycleTeams = useMemo(() => [...new Set(config.projects.map((p) => p.team))].sort().join(","), [config]);
  const cycleInFlight = useRef(false);
  const refreshCycle = useCallback(async () => {
    if (cycleInFlight.current) return;
    cycleInFlight.current = true;
    try {
      setCycle(await fetchCycle(cycleTeams ? cycleTeams.split(",") : []));
      // Its own source, so a good cycle fetch doesn't clear the issues poll's error (or the reverse).
      pollOk("Linear cycle");
    } catch (e) {
      pollFailed("Linear cycle", e as Error);
    } finally {
      cycleInFlight.current = false;
    }
  }, [cycleTeams, pollOk, pollFailed]);
  const refreshCycleRef = useRef(refreshCycle);
  refreshCycleRef.current = refreshCycle;
  const issuesScopeRef = useRef(issuesScope);
  issuesScopeRef.current = issuesScope;

  /** Linear and GitHub fail independently: a gh error still leaves the Linear half of the brief. */
  const refreshToday = useCallback(async () => {
    const since = briefCutoff();
    const [done, prs] = await Promise.allSettled([fetchDoneSince(since), fetchPRs(config, since)]);
    if (done.status === "rejected") pollFailed("Linear", done.reason as Error);
    else pollOk("Linear");
    if (prs.status === "rejected") pollFailed("GitHub", prs.reason as Error);
    else pollOk("GitHub");
    setToday((prev) => ({
      done: done.status === "fulfilled" ? done.value : (prev?.done ?? []),
      open: prs.status === "fulfilled" ? prs.value.open : (prev?.open ?? []),
      merged: prs.status === "fulfilled" ? prs.value.merged : (prev?.merged ?? []),
    }));
  }, [config, pollOk, pollFailed]);

  /** Each source fails on its own; a missing one counts as empty rather than hiding the rest. */
  const refreshStats = useCallback(async () => {
    const since = rangeStart(statsRange);
    const [usage, done, prs, repos] = await Promise.allSettled([scanUsage(since), fetchDoneSince(since), fetchPRs(config, since), repoProjects(config)]);
    if (usage.status === "rejected") say(`Transcripts: ${(usage.reason as Error).message}`, "red");
    if (done.status === "rejected") pollFailed("Linear", done.reason as Error);
    else pollOk("Linear");
    if (prs.status === "rejected") pollFailed("GitHub", prs.reason as Error);
    else pollOk("GitHub");
    const input = {
      usage: usage.status === "fulfilled" ? usage.value : [],
      done: done.status === "fulfilled" ? done.value : [],
      merged: prs.status === "fulfilled" ? prs.value.merged : [],
      repoProjects: repos.status === "fulfilled" ? repos.value : new Map<string, string>(),
    };
    // Work goes to its issue's project; look up the issues that aren't in `done` (canceled, closed earlier, someone else's).
    const issueIn = issueFinder(config);
    const have = new Set(input.done.map((i) => i.identifier));
    const ids = [...input.usage.map((b) => issueIn({ branch: b.branch, path: b.cwd })), ...input.merged.map((p) => issueIn({ text: p.issue }))];
    const others = await fetchIssuesById(ids.filter((id): id is string => !!id && !have.has(id)));
    setStatsData({ range: statsRange, input: { ...input, others } });
  }, [config, say, statsRange, pollOk, pollFailed]);

  useEffect(() => {
    if (tab !== "stats") return;
    void refreshStats();
    const t = setInterval(refreshStats, LINEAR_POLL_MS);
    return () => clearInterval(t);
  }, [tab, refreshStats]);

  // Fetched once so the header knows whether there's a cycle to switch to; polled only while it's shown.
  useEffect(() => void refreshCycle(), [refreshCycle]);
  useEffect(() => {
    if (tab !== "issues" || issuesScope !== "cycle") return;
    const t = setInterval(refreshCycle, LINEAR_POLL_MS);
    return () => clearInterval(t);
  }, [tab, issuesScope, refreshCycle]);

  // Only polled while the Today tab is open; GitHub search has a tight rate limit.
  useEffect(() => {
    if (tab !== "today") return;
    void refreshToday();
    const t = setInterval(refreshToday, LINEAR_POLL_MS);
    return () => clearInterval(t);
  }, [tab, refreshToday]);

  // Local app URLs for Sessions, only for projects with `"linctl": true`.
  useEffect(() => {
    if (!config.projects.some((p) => p.linctl)) return;
    const refresh = () => void fetchDevServers(config).then(setDevServers, () => {});
    refresh();
    const t = setInterval(refresh, DEV_POLL_MS);
    return () => clearInterval(t);
  }, [config]);

  useEffect(() => {
    const check = () => void refreshLatest().then((v) => setUpdate(updateNotice(v)));
    check();
    const t = setInterval(check, 60 * 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    void refreshIssues();
    void refreshTree();
    const a = setInterval(refreshTree, REX_POLL_MS);
    const b = setInterval(refreshIssues, LINEAR_POLL_MS);
    return () => (clearInterval(a), clearInterval(b));
  }, [refreshIssues, refreshTree]);

  // Fast agent check: costs nothing with no agents open. A close refetches the list so the issue leaves it now.
  useEffect(() => {
    if (!config.autoCloseDone) return;
    const t = setInterval(async () => {
      if (!agentsRef.current.size || !treeRef.current.length) return;
      const closed = await autoClose(() => closeFinishedNow(config, agentsRef.current, treeRef.current));
      if (closed.length) void refreshIssues();
    }, viaMcp() ? AGENT_CHECK_MCP_MS : AGENT_CHECK_MS);
    return () => clearInterval(t);
  }, [config, autoClose, refreshIssues]);

  const agents = useMemo(() => agentsByIssue(tree), [tree]);
  agentsRef.current = agents;
  treeRef.current = tree;
  // Display name per issue: the Rex session label from config ("Web App"), else Linear project or team.
  // Runs in the background: you can keep working, and several can be in flight.
  const capture = useCallback(
    async (text: string, target: string | null, start: boolean, fb?: FeedbackDraft) => {
      setCapturing((n) => n + 1);
      say(`${fb ? "Sending feedback" : "Creating issue"}: "${text}"…`, "cyan");
      try {
        const rs = fb?.endpoint
          ? [await sendFeedback(text, config, fb.context, fb.endpoint)]
          : await captureIssues(text, config, target, fb && config.feedback ? { feedback: config.feedback, context: fb.context } : {});
        // Sent to the maintainer: nothing in your Linear to refresh or start.
        if (fb?.endpoint) return say(`Sent ${rs[0]!.id} ${rs[0]!.title} · thanks`, "green");
        const created = rs.filter((r) => !r.duplicate);
        const dupes = rs.filter((r) => r.duplicate);
        // One issue: its title. Several: just the IDs, to fit the status line.
        const one = (r: (typeof rs)[0]) => (rs.length === 1 ? `${r.id} ${r.title}` : r.id);
        const parts = [created.length && `Created ${created.map(one).join(", ")}`, dupes.length && `Already exists: ${dupes.map(one).join(", ")}`].filter(Boolean);
        say(parts.join(" · "), created.length ? "green" : "yellow");
        const fresh = await refreshIssues();
        // Sub-issues are covered by their parent's agent.
        const toStart = start ? created.filter((r) => !r.sub) : [];
        if (toStart.length && fresh) {
          const byId = new Map(fresh.flatMap((i) => [i, ...i.children]).map((i) => [i.identifier, i]));
          // One launch at a time: parallel ones can race to create the same Rex session.
          while (busy.current) await new Promise((r) => setTimeout(r, 500));
          busy.current = true;
          const failed: string[] = [];
          try {
            for (const r of toStart) {
              const issue = byId.get(r.id);
              if (!issue) {
                failed.push(`${r.id} (not in your issues yet)`);
                continue;
              }
              say(`Starting ${r.id} in the background…`, "cyan");
              await launch(issue, config, "tab", false).catch((e: Error) => failed.push(`${r.id} (${e.message})`));
            }
          } finally {
            busy.current = false;
          }
          const ok = toStart.length - failed.length;
          say([ok && `Started ${ok} in the background`, failed.length && `couldn't start ${failed.join(", ")}`].filter(Boolean).join(" · "), failed.length ? "yellow" : "green");
          void refreshIssues();
          void refreshTree();
        }
      } catch (e) {
        setFailedCapture({ text, target, start, feedback: fb });
        say(`${(e as Error).message} · ${fb ? "f" : "n"} to retry`, "red");
      } finally {
        setCapturing((n) => n - 1);
      }
    },
    [config, say, refreshIssues, refreshTree],
  );
  const projectOf = useCallback((i: Issue) => projectFor(config, i.team, i.project)?.session ?? i.project ?? i.team, [config]);
  // The issue's Linear project when a whole-team entry holds it, which its session name alone would hide (SIDE-381).
  const teamProjectOf = useCallback((i: Issue) => {
    const p = projectFor(config, i.team, i.project);
    return p && !p.project ? i.project : null;
  }, [config]);
  // Session, then the Linear project inside a team scope: "Platform · Billing".
  const scopeOf = useCallback((i: Issue) => [projectOf(i), teamProjectOf(i)].filter(Boolean).join(" · "), [projectOf, teamProjectOf]);
  // The views below see demo projects alone in demo mode, and everything but them otherwise. Background work keeps using `issues`.
  const shownProject = useMemo(() => {
    const demos = new Set(config.projects.filter((p) => p.demo).map((p) => p.session));
    return (project: string) => demos.has(project) === config.demoMode;
  }, [config]);
  // Issues and Backlog list configured projects only (SIDE-261), plus any issue with an agent running (one launched in a
  // picked repo, SIDE-258), so a live agent never drops off the list.
  const shownIssues = useMemo(
    () => issues.filter((i) => (projectFor(config, i.team, i.project) || agents.has(i.identifier)) && shownProject(projectOf(i))),
    [issues, config, agents, shownProject, projectOf],
  );
  const shownToday = useMemo<TodayData | null>(() => {
    if (!today) return today;
    const byId = new Map([...issues.flatMap((i) => [i, ...i.children]), ...today.done].map((i) => [i.identifier, i]));
    // A PR whose issue isn't loaded shows outside demo mode only.
    const ours = (p: PR) => {
      const i = p.issue && byId.get(p.issue);
      return i ? shownProject(projectOf(i)) : !config.demoMode;
    };
    return { done: today.done.filter((i) => shownProject(projectOf(i))), open: today.open.filter(ours), merged: today.merged.filter(ours) };
  }, [today, issues, shownProject, projectOf, config.demoMode]);
  const captureProjects = useMemo(() => config.projects.map((p) => p.session).filter(shownProject), [config, shownProject]);
  // Header counts: agents in shown sessions.
  const shownAgents = useMemo(() => {
    const sessions = new Set(tree.filter((s) => shownProject(s.label)).map((s) => s.sessionId));
    return [...agents.values()].filter((a) => !!a.sessionId && sessions.has(a.sessionId));
  }, [tree, agents, shownProject]);
  // Backlog's own fetch, shown like `shownIssues`. Until it loads, "mine" shows the shared fetch's backlog; other scopes wait.
  const backlogLoaded = backlog?.scope === backlogScope;
  const shownBacklog = useMemo(
    () =>
      backlog?.scope === backlogScope
        ? backlog.issues.filter((i) => shownProject(projectOf(i)))
        : backlogScope === "mine"
          ? shownIssues.filter((i) => i.state.type === "backlog")
          : [],
    [backlog, backlogScope, shownIssues, shownProject, projectOf],
  );
  /** Teams without an active cycle never see the scope; while the first fetch is out, a Cycle default waits for it. */
  const hasCycle = !!cycle?.cycles.length;
  const cycleScope = tab === "issues" && issuesScope === "cycle" && (hasCycle || !cycle);
  const tabIssues = useMemo(
    () =>
      cycleScope
        ? // The whole cycle, every status and project: ones alto doesn't cover list last (cycleRows). Demo mode still applies.
          (cycle?.issues ?? []).filter((i) => shownProject(projectOf(i)))
        : // Sub-issues only: each one lands in the tab of its own status, not its parent's.
          (subsOnly ? subIssuesOnly(tab === "backlog" ? shownBacklog : shownIssues, paused) : tab === "backlog" ? shownBacklog : shownIssues).filter(
            (i) => (tab === "backlog" ? i.state.type === "backlog" : i.state.type !== "backlog"),
          ),
    [cycleScope, cycle, shownProject, projectOf, shownIssues, shownBacklog, tab, subsOnly, paused],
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
      (i) => (!project || projectOf(i) === project) && (!f || [i, ...i.children].some((x) => `${x.identifier} ${x.title} ${scopeOf(i)}`.toLowerCase().includes(f))),
    );
  }, [tabIssues, filter, project, projectOf, scopeOf]);
  const iRows = useMemo(
    () => [
      ...(cycleScope
        ? cycleRows(visibleIssues.filter((i) => !paused.has(i.identifier)), expanded, (i) => !projectFor(config, i.team, i.project) && !agents.has(i.identifier))
        : (tab === "backlog" ? backlogRows : issueRows)(visibleIssues.filter((i) => !paused.has(i.identifier)), expanded)),
      ...pausedRows(visibleIssues.flatMap((i) => [i, ...i.children]).filter((i) => paused.has(i.identifier)), showPaused, expanded),
    ],
    [visibleIssues, tab, cycleScope, config, agents, expanded, paused, showPaused],
  );
  const stats = useMemo(
    () => (statsData?.range === statsRange ? buildStats(config, statsRange, statsData.input, issues, projectOf) : null),
    [statsData, statsRange, config, issues, projectOf],
  );
  const sRows = useMemo(() => (stats ? statsRows(stats, statsMetric, statsGroup) : []), [stats, statsMetric, statsGroup]);
  const dRows = useMemo<TodayRow[]>(() => (shownToday ? todayRows(shownIssues, shownToday, agents) : []), [shownIssues, shownToday, agents]);

  const rewriteBrief = useCallback(async () => {
    if (writing.current || !today) return;
    writing.current = true;
    setBriefWriting(true);
    try {
      await catchingUp.current;
      const yesterday = loadLog(shiftPeriod(periodOf("day"), -1));
      // Written from what Today shows (never demo projects: the brief is hidden in demo mode).
      const facts = briefFacts(shownIssues, shownToday ?? today, agents, projectOf, config, await runBriefCommands(config));
      setBrief(await writeBrief(yesterday ? `${facts}\n\n## Yesterday's log (context; don't repeat it)\n${yesterday.text}` : facts, config));
      setBriefScroll(0);
    } catch (e) {
      say((e as Error).message, "red");
    } finally {
      writing.current = false;
      setBriefWriting(false);
    }
  }, [today, shownToday, shownIssues, agents, projectOf, config, say]);

  // First visit of the day writes the brief once both Linear and GitHub data are in; after that it's cached.
  useEffect(() => {
    if (tab === "today" && !brief && today && issues.length && !writing.current) void rewriteBrief();
  }, [tab, brief, today, issues.length, rewriteBrief]);
  /**
   * Gathers the period's facts; writes the log if there's none (or `force`), else flags it stale when the facts moved on.
   * `signoff` (days only) writes the editorial version with a pace comparison; a rewrite of a signed-off day stays editorial.
   * Results for a period you've since left are dropped from the UI (the log is still saved).
   */
  const loadPeriodLog = useCallback(
    async (period: Period, force = false, signoff = false) => {
      const shown = () => shownPeriod.current === period.key;
      const cached = loadLog(period);
      const editorial = period.kind === "day" && (signoff || (force && cached?.style === "editorial"));
      const writing = editorial ? "Signing off: writing the day's overview…" : `Writing the ${period.kind === "day" ? "day's log" : `${period.kind}ly rollup`}…`;
      if (logWriting.current.has(period.key)) return setLogStatus(writing);
      setLogStatus(editorial ? "Gathering the day and the 7 before it…" : "Gathering git, GitHub, Linear and Claude sessions…");
      try {
        const warn = (m: string) => say(m, "red");
        const { days, pace } = editorial ? await paceFor(config, period, warn) : { days: await factsFor(config, period, warn), pace: "" };
        if (shown()) setLogCounts(countFacts(days));
        if (cached && !force) {
          if (shown()) setLogStale(cached.hash !== factsHash(factsText(period, days)));
          return;
        }
        if (!shown()) return; // skimmed past it: don't spend a model call
        logWriting.current.add(period.key);
        if (shown()) setLogStatus(writing);
        const entry = await writeLog(config, period, days, editorial ? { pace } : undefined).finally(() => logWriting.current.delete(period.key));
        if (shown()) setLogEntry(entry);
      } catch (e) {
        say((e as Error).message, "red");
      } finally {
        if (shown()) setLogStatus("");
      }
    },
    [config, say],
  );

  // Cached text shows at once; gathering waits a beat so skimming with [ ] doesn't fire a GitHub search per period.
  useEffect(() => {
    if (tab !== "log") return;
    setLogEntry(loadLog(logPeriod));
    setLogStale(false);
    setLogCounts(null);
    setLogScroll(0);
    setLogStatus("");
    const t = setTimeout(() => void loadPeriodLog(logPeriod), 300);
    return () => clearTimeout(t);
  }, [tab, logPeriod, loadPeriodLog]);

  // Chips skip sessions that only hold alto itself (e.g. Command Center).
  const shownTree = useMemo(() => tree.filter((s) => shownProject(s.label)), [tree, shownProject]);
  const sessionLabels = useMemo(
    () => shownTree.filter((s) => s.windows.some((w) => w.blocks.some((b) => b.label !== "alto"))).map((s) => s.label),
    [shownTree],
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
  const devOf = useCallback((b?: rex.RexBlock) => devServerFor(devServers, b?.process?.cwd), [devServers]);
  const tRows = useMemo(() => {
    const sessions = sessionFilter ? shownTree.filter((s) => s.label === sessionFilter) : shownTree;
    const panes = sessionsBy === "linear" ? linearRows(sessions, issueOf, claudeOnly) : (sessionsBy === "status" ? statusRows : treeRows)(sessions, claudeOnly);
    // Stale worktrees aren't panes: hidden when showing only Claude panes.
    const inView = (project: string) => (sessionFilter ? project === sessionFilter : shownProject(project));
    const worktrees = claudeOnly ? [] : staleRows(stale.filter((w) => inView(w.project)));
    const pausedList = issues.flatMap((i) => [i, ...i.children]).filter((i) => paused.has(i.identifier) && inView(projectOf(i)));
    return [...panes, ...pausedTreeRows(pausedList, projectOf, showPaused), ...worktrees];
  }, [shownTree, sessionsBy, sessionFilter, shownProject, issueOf, claudeOnly, stale, issues, paused, projectOf, showPaused]);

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
      setStatsCursor((c) => Math.max(0, Math.min(c, sRows.length - 1))),
    [sRows],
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

  const captain = () => void run("Opening the captain", async () => (await openCaptain(config)).warning);

  const updatePaused = (ids: string[], on: boolean) => {
    setPaused(ids, on);
    setPausedIds(pausedIssues());
  };

  /** Finished issues, and paused ones with a recorded Claude session, reopen their old conversation instead of starting over. */
  const resumable = (issue: Issue) => {
    if (isFinished(issue.state.type)) return true;
    const prev = paused.has(issue.identifier) && readState().launches[issue.identifier];
    return !!prev && !!claudeSessionFor(prev);
  };

  /**
   * Closes the issue's agent pane and moves it to the Paused section; on a paused issue, moves it back.
   * Closing a working or waiting agent asks first. Its conversation is kept: enter resumes it.
   */
  const togglePause = (issue: Issue) => {
    const id = issue.identifier;
    if (paused.has(id)) return (updatePaused([id], false), say(`Unpaused ${id}`, "green"));
    const agent = agents.get(id);
    const pause = async () => {
      if (agent?.block) await closeAgentPane(agent, treeRef.current);
      updatePaused([id], true);
    };
    const state = agent?.block?.status?.state;
    if (state === "working" || state === "blocked") {
      setConfirm({ message: `${id}'s agent is ${state === "working" ? "working" : "waiting on you"}. Close it and pause?`, label: `Pausing ${id}`, run: pause });
      return setMode("confirm");
    }
    return void run(`Pausing ${id}`, pause);
  };

  /**
   * Closes the issue's agent and every other pane in its worktree, then removes the worktree. Always asks first,
   * naming what's lost. Its conversation is kept: enter resumes it in a rebuilt worktree.
   */
  const closeAndClean = (id: string) =>
    void (async () => {
      const agent = agents.get(id);
      const ws = await issueWorktrees(config, id).catch(() => []);
      if (!agent?.block && !ws.length) return say(`${id} has no agent or worktree to close`, "yellow");
      setConfirm({
        message: closePrompt(id, agent?.block?.status?.state, ws),
        label: `Closing ${id}`,
        run: async () => {
          const msg = await closeIssue(config, treeRef.current, id, agent?.block?.blockId, ws);
          setStale((prev) => prev.filter((x) => !ws.some((w) => w.path === x.path)));
          return msg;
        },
      });
      setMode("confirm");
    })();

  /** `M` in a project whose work lands locally: rebase the issue's branch onto the local default branch, then mark it Done. */
  const landSelected = (issue: Issue) =>
    void (async () => {
      const id = issue.identifier;
      const busyMsg = agentBusy(id, agents.get(id)?.block?.status?.state);
      if (busyMsg) return say(busyMsg, "yellow");
      const plan = await planLand(config, issue).catch((e: Error) => (say(e.message, "yellow"), null));
      if (!plan) return;
      setConfirm({
        message: landQuestion(plan),
        label: `Landing ${id} on ${plan.base}`,
        run: async () => {
          try {
            const warning = await landIssue(plan, issue);
            void refreshIssues();
            return warning;
          } catch (e) {
            if (e instanceof LandConflict) return `${e.message} · C has its agent rebase and resolve them`;
            throw e;
          }
        },
      });
      setMode("confirm");
    })();

  /**
   * W: scans worktrees now (a dry run, so nothing goes before the y/n), then offers to remove every one cleanup would
   * remove plus every stale one, in the session filter's project if set. Names what's lost; unmerged branches are kept.
   */
  const cleanStale = () =>
    void (async () => {
      if (busy.current) return;
      // An empty tree would hide panes still open in a worktree.
      if (!treeRef.current.length) return say("Waiting for Rex to load", "yellow");
      say("Checking worktrees…", "cyan");
      const result = await cleanupWorktrees(treeRef.current, config, { dryRun: true }).catch((e: Error) => (say(e.message, "red"), null));
      if (!result) return;
      setStale(result.stale);
      const inScope = (w: StaleWorktree) => !sessionFilter || w.project === sessionFilter;
      const list = [...result.removable, ...result.stale].filter(inScope);
      if (!list.length) return say(`No stale worktrees${sessionFilter ? ` in ${sessionFilter}` : ""}`, "green");
      const dirty = list.filter((w) => w.dirty);
      const kept = list.filter((w) => w.ahead > 0 && w.branch).length;
      const notes = [
        dirty.length && `uncommitted files in ${dirty.map((w) => w.name).join(", ")} will be lost`,
        kept && `${kept === 1 ? "1 branch" : `${kept} branches`} with unmerged commits ${kept === 1 ? "is" : "are"} kept`,
      ].filter(Boolean);
      setFlash(null);
      setConfirm({
        message: `Remove ${list.length} worktree${list.length > 1 ? "s" : ""} (${list.map((w) => w.name).join(", ")})?${notes.length ? ` ${notes.join("; ")}.` : ""}`,
        label: `Removing ${list.length} worktree${list.length > 1 ? "s" : ""}`,
        run: async () => {
          const msg = await removeWorktrees(config, list, treeRef.current);
          // Skipped ones (a pane opened since the scan) stay listed.
          setStale((prev) => prev.filter((x) => existsSync(x.path)));
          return msg;
        },
      });
      setMode("confirm");
    })();

  /**
   * Opens a PR where Settings says: GitHub, or Linear's review page (GitHub if Linear hasn't synced it) in the system
   * browser or, for "terminal", in a terminal-browser split beside `issueId`'s agent pane (beside alto when it has none).
   */
  const openPr = async (url: string, issueId?: string) => {
    const { prTarget } = config;
    if (prTarget !== "linear" && prTarget !== "terminal") return void openUrl(url);
    const review = await linearReviewUrl(url).catch(() => undefined);
    const warning = review ? undefined : "PR isn't in Linear yet; opened on GitHub";
    if (prTarget === "terminal") return openInPane(review ?? url, `Opening PR #${url.split("/").pop()}`, issueId, warning);
    if (warning) say(warning, "yellow");
    void openUrl(review ?? url);
  };

  const openInPane = (url: string, label: string, issueId?: string, warning?: string) => {
    const bin = findBin("terminal-browser");
    if (!bin) return say("terminal-browser isn't installed (brew install terminal-browser)", "yellow");
    const agent = issueId ? agents.get(issueId) : undefined;
    const sessionId = agent?.block ? agent.sessionId : rex.currentSession();
    const anchor = agent?.block?.blockId ?? rex.currentBlock();
    if (!sessionId || !anchor) return void openUrl(url);
    void run(label, async () => {
      const blockId = await rex.splitRun(sessionId, anchor, rex.PR_PANE, rex.browserArgv(bin, url));
      // Splitting beside alto keeps alto's tab in front; an agent's tab has to be brought forward.
      if (agent?.block) await rex.jumpTo(sessionId, agent.windowId, blockId);
      if (config.zoomBrowser) await rex.zoom(sessionId, blockId);
      return warning;
    });
  };

  const settingRows = settingsRows(config);
  /** Moves the selected setting to its next/previous option and saves it to config.json. */
  const cycleSetting = (delta: number) => {
    const row = settingRows[settingsCursor];
    if (!row || row.text !== undefined) return;
    const n = row.options.length;
    const i = row.selected < 0 ? 0 : (row.selected + delta + n) % n;
    const patch =
      row.id === "agent"
        ? { agentCommand: AGENTS[i]!.command }
        : row.id === "land"
          ? { land: LAND_MODES[i]!.id }
        : row.id === "pr"
          ? { prTarget: PR_TARGETS[i]!.id }
          : row.id === "zoom"
            ? { zoomBrowser: BROWSER_SPLITS[i]!.zoom }
            : row.id === "scope"
              ? { issuesScope: i === 1 ? ("cycle" as const) : ("mine" as const) }
            : row.id === "demo"
              ? { demoMode: i === 1 }
              : row.id === "conflicts"
                ? { autoFixConflicts: i === 1 }
                : row.id === "backlog"
                  ? { backlogScope: BACKLOG_SCOPES[i]!.id }
                  : { autoOpenReview: i === 1 };
    // The new default applies now too, not just next launch.
    if (row.id === "backlog") setBacklogScope(BACKLOG_SCOPES[i]!.id);
    if (row.id === "scope") setIssuesScope(i === 1 ? "cycle" : "mine");
    // Turning auto-open on shouldn't open every PR that's already up; only ones that appear from now on.
    if (row.id === "review" && i === 1) seedOpenedReviews(issues);
    try {
      setConfig(saveConfig(patch));
      say(`${row.label}: ${row.options[i]}${row.selected < 0 ? " (replaced custom command)" : ""}`, "green");
    } catch (e) {
      say(`Couldn't save config: ${(e as Error).message}`, "red");
    }
  };

  /** Saves the edited Claude CLI path; empty goes back to `claude` on PATH. */
  const saveClaudePath = (typed: string) => {
    try {
      const next = saveConfig({ claudePath: typed.trim() || "claude" });
      setConfig(next);
      const found = resolveClaude(claudeBin(next));
      say(found ? `Claude CLI: ${found}` : `Claude CLI: ${next.claudePath} not found`, found ? "green" : "yellow");
    } catch (e) {
      say(`Couldn't save config: ${(e as Error).message}`, "red");
    }
  };

  /** `focus: false` launches in the background and stays on alto. */
  const showDetail = (issue: Issue) => {
    setDetail({ issue, text: null });
    setDetailScroll(0);
    setMode("detail");
    // Drop a late reply if another issue was opened meanwhile.
    const settle = (next: { issue: Issue; text: string | null; error?: string }) => setDetail((cur) => (cur?.issue.id === issue.id ? next : cur));
    fetchIssueDetail(issue.identifier).then(
      (d) => settle({ issue, text: detailMarkdown(issue, d) }),
      (e: Error) => settle({ issue, text: null, error: `Couldn't load ${issue.identifier}: ${e.message}` }),
    );
  };

  /** Backlog and cycle issues (the ones that carry an assignee) that aren't mine get assigned to me before launching. */
  const claimable = (i: Issue) => !i.mine && i.assignee !== undefined;

  const assignThen = (list: Issue[], next: () => void) => {
    const ids = list.map((i) => i.identifier).join(", ");
    say(`Assigning ${ids} to you…`, "cyan");
    void Promise.all(list.map(assignToMe)).then(next, (e: Error) => say(`Couldn't assign ${ids}: ${e.message}`, "red"));
  };

  /**
   * Assigns the list's claimable issues to me, then runs `next`. Taking one that's someone else's asks first.
   * `defer`: only ask; `next` assigns (pickRepo, once a repo is picked, so cancelling leaves it as it was).
   */
  const claimThen = (list: Issue[], next: () => void, defer = false) => {
    const take = list.filter(claimable);
    if (!take.length) return next();
    const go = defer ? next : () => assignThen(take, next);
    const others = take.filter((i) => i.assignee);
    if (!others.length) return go();
    const first = others[0]!;
    setConfirm({
      message:
        others.length === 1
          ? `${first.identifier} is assigned to ${first.assignee}. Assign it to you and launch?`
          : `${others.map((i) => i.identifier).join(", ")} are assigned to others. Assign them to you and launch?`,
      label: "Assigning",
      run: async () => {},
      onYes: go,
    });
    setMode("confirm");
  };

  /**
   * `agentCommand` launches with that agent instead of the default; ignored when focusing or resuming.
   */
  const openIssue = (issue: Issue, mode: LaunchMode, focus = true, agentCommand?: string) => {
    const agent = agents.get(issue.identifier);
    const resuming = resumable(issue);
    // Unpaused only once the launch actually runs (run skips it while another is in flight).
    const unpause = () => paused.has(issue.identifier) && updatePaused([issue.identifier], false);
    if (agent?.sessionId) {
      if (!focus) return say(`${issue.identifier} is already running`, "yellow");
      unpause();
      return jump(agent.sessionId, agent.windowId, agent.block?.blockId, `Focusing ${issue.identifier}`);
    }
    // Resuming doesn't move the issue back to In Progress.
    if (resuming) return run(`Resuming ${issue.identifier}`, async () => (unpause(), (await resume(issue, config, mode, focus)).warning));
    // Outside alto's projects: ask now if it's someone else's, assign once a repo is picked.
    if (!projectForIssue(issue, config)) return claimThen([issue], () => pickRepo(issue, mode, focus, agentCommand, claimable(issue)), true);
    if (claimable(issue)) return claimThen([issue], () => openIssue({ ...issue, mine: true, assignee: undefined }, mode, focus, agentCommand));
    return run(`Launching ${issue.identifier}`, async () => {
      unpause();
      const { warning } = await launch(issue, agentCommand ? { ...config, agentCommand } : config, mode, focus);
      // Launch moved it to In Progress; refetch now rather than on the next 60s poll.
      void refreshIssues();
      return warning;
    });
  };

  const pendingLaunch = useRef(firstLaunch);
  useEffect(() => {
    const id = pendingLaunch.current;
    if (!id || loading) return;
    pendingLaunch.current = undefined;
    const issue = issues.flatMap((i) => [i, ...i.children]).find((i) => i.identifier === id);
    if (issue) openIssue(issue, "tab");
    else say(`${id} isn't in your issues anymore`, "yellow");
  }, [issues, loading]);

  /**
   * No config project matches the issue's team/project: pick one of the configured repos to launch it in, once.
   * Resume and conflict fixes find it again from the launch's worktree.
   */
  const pickRepo = (issue: Issue, mode: LaunchMode, focus: boolean, agentCommand?: string, take = false) => {
    const scope = `${issue.team}${issue.project ? ` / ${issue.project}` : ""}`;
    const repos = [...new Map(config.projects.map((p) => [`${p.repo}\0${p.session}`, p])).values()];
    if (!repos.length) return say(`No projects configured; run \`alto init\` to add one for ${scope}`, "yellow");
    void openPicker("repos", `no repo for ${scope} · launch ${issue.identifier} in`, async () =>
      repos.map((p) => ({
        key: `${p.repo}\0${p.session}`,
        label: p.session,
        detail: p.repo,
        run: () =>
          void run(`Launching ${issue.identifier} in ${p.session}`, async () => {
            if (paused.has(issue.identifier)) updatePaused([issue.identifier], false);
            if (take) await assignToMe(issue);
            const { warning } = await launch(issue, agentCommand ? { ...config, agentCommand } : config, mode, focus, undefined, p);
            void refreshIssues();
            return warning;
          }),
      })),
    );
  };

  /**
   * `A`: pick the agent before launching, instead of the default. Only for a fresh launch: a running agent is
   * focused and a finished one resumed, as with enter.
   */
  const pickAgent = (issue: Issue) => {
    if (agents.get(issue.identifier)?.sessionId || resumable(issue)) return openIssue(issue, "tab");
    const installed = (bin: string) => (bin === "claude" ? resolveClaude(claudeBin(config)) : findBin(bin));
    const custom = AGENTS.some((a) => a.command === config.agentCommand)
      ? []
      : [{ key: "custom", label: config.agentCommand, detail: "default", run: () => openIssue(issue, "tab", true) }];
    void openPicker("agents", `launch ${issue.identifier} with`, async () => [
      ...custom,
      ...AGENTS.map((a) => ({
        key: a.bin,
        label: a.label,
        detail: [a.command === config.agentCommand && "default", a.experimental && "experimental", !installed(a.bin) && "not installed"].filter(Boolean).join(" · "),
        run: () => (installed(a.bin) ? openIssue(issue, "tab", true, a.command) : say(`${a.bin} isn't on your PATH`, "yellow")),
      })),
    ]);
  };

  /** `C`: has the issue's agent fix merge conflicts now, resuming its old conversation where openIssue would. */
  const fixConflicts = (issue: Issue) => {
    const id = issue.identifier;
    const agent = agents.get(id);
    if (agent?.sessionId && agent.block) {
      if (!isClaude(agent.block)) return say(`${id}'s pane isn't running Claude`, "yellow");
      // Enter would answer whatever it's asking (e.g. approve a permission prompt).
      if (agent.block.status?.state === "blocked") return say(`${id}'s agent is waiting on you; answer it first`, "yellow");
      return run(`Sending ${id} to fix conflicts`, () => sendConflictFix(issue, config, agent, true, false));
    }
    return run(`Launching ${id} to fix conflicts`, async () => {
      const resumeIt = resumable(issue);
      if (paused.has(id)) updatePaused([id], false);
      const warning = await sendConflictFix(issue, config, undefined, true, resumeIt);
      void refreshIssues();
      return warning;
    });
  };

  /**
   * Launches every marked issue, one at a time (parallel launches could race to create the same Rex session).
   * Only the last one takes focus, unless `background` keeps them all behind alto.
   */
  const openMarked = (mode: LaunchMode, background = false) => {
    if (busy.current) return say("Wait for the current launch to finish", "yellow");
    // Mine first: Backlog's and the cycle's copies (which carry assignees) win.
    const byId = new Map([...issues, ...(cycleScope ? (cycle?.issues ?? []) : []), ...(tab === "backlog" ? shownBacklog : [])].flatMap((i) => [i, ...i.children]).map((i) => [i.identifier, i]));
    const all = [...marked].flatMap((id) => byId.get(id) ?? []);
    // A batch can't stop to pick a repo per issue: ones outside alto's projects are left for enter.
    const outside = all.filter((i) => !projectForIssue(i, config) && !agents.has(i.identifier)).map((i) => i.identifier);
    const list = all.filter((i) => !outside.includes(i.identifier));
    if (!list.length) return say(`Not in alto: ${outside.join(", ")} · enter on each picks a repo`, "yellow");
    launchAll(list, mode, background, outside);
  };

  const launchAll = (list: Issue[], mode: LaunchMode, background: boolean, outside: string[] = []) => {
    setMarked(new Set());
    const running = list.filter((i) => agents.has(i.identifier)).map((i) => i.identifier);
    const todo = list.filter((i) => !agents.has(i.identifier));
    if (!todo.length) return say(`Already running: ${running.join(", ")}`, "yellow");
    const resumes = new Set(todo.filter(resumable).map((i) => i.identifier));
    return claimThen(todo.filter((i) => !resumes.has(i.identifier)), () => launchMarked(list, todo, running, resumes, mode, background, outside));
  };

  /** `list`: every marked issue (unpaused); `todo`: the ones without an agent, launched or resumed in order. */
  /** `outside`: marked issues left out because they're in no configured project (enter picks a repo for each). */
  const launchMarked = (list: Issue[], todo: Issue[], running: string[], resumes: Set<string>, mode: LaunchMode, background: boolean, outside: string[]) =>
    run(`Launching ${todo.length} issue${todo.length > 1 ? "s" : ""}`, async () => {
      updatePaused(list.map((i) => i.identifier), false);
      const failed: string[] = [];
      const warnings: string[] = [];
      for (const [n, issue] of todo.entries()) {
        say(`Launching ${n + 1}/${todo.length}: ${issue.identifier}…`, "cyan");
        const focus = !background && n === todo.length - 1;
        try {
          const r = resumes.has(issue.identifier) ? await resume(issue, config, mode, focus) : await launch(issue, config, mode, focus);
          if (r.warning) warnings.push(r.warning);
        } catch (e) {
          failed.push(`${issue.identifier} (${(e as Error).message})`);
        }
      }
      void refreshIssues();
      const notes = [
        failed.length && `failed: ${failed.join(", ")}`,
        running.length && `already running: ${running.join(", ")}`,
        outside.length && `not in alto (enter picks a repo): ${outside.join(", ")}`,
        ...warnings,
      ].filter(Boolean);
      return notes.length ? `Launched ${todo.length - failed.length}/${todo.length} · ${notes.join(" · ")}` : undefined;
    });

  const toggleMarked = (id: string) =>
    setMarked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const moveToProject = (issue: Issue, p: Project | null) =>
    void run(`Moving ${issue.identifier} to ${p?.name ?? "no project"}`, async () => {
      await setIssueProject(issue, p);
      await refreshIssues();
    });

  const moveToState = (issue: Issue, s: IssueState) =>
    void run(`Moving ${issue.identifier} to ${s.name}`, async () => {
      await setIssueState(issue, s);
      await refreshIssues();
    });

  /** Opens the palette as a picker once `load` resolves; `what` names it in the loading message. */
  const openPicker = async (what: string, prompt: string, load: () => Promise<PaletteItem[]>, create?: (query: string) => PaletteItem[]) => {
    say(`Loading ${what}…`, "cyan");
    try {
      const items = await load();
      setFlash(null);
      setPick({ prompt, items, create });
      setQuery("");
      setPaletteCursor(0);
      setMode("palette");
    } catch (e) {
      say((e as Error).message, "red");
    }
  };

  const pickProject = (issue: Issue) =>
    openPicker("projects", `move ${issue.identifier} to project`, async () => [
      // Other teams' projects name their teams: picking one adds the issue's team to it if Linear requires that.
      ...(await fetchProjects(issue.team)).map((p) => ({
        key: p.id,
        label: p.name,
        detail: p.name === issue.project ? "current" : p.teams.includes(issue.team) ? "" : p.teams.join(", "),
        run: () => moveToProject(issue, p),
      })),
      { key: "none", label: "No project", detail: issue.project ? "" : "current", run: () => moveToProject(issue, null) },
    ]);

  const pickStatus = (issue: Issue) =>
    openPicker(`${issue.team} statuses`, `set ${issue.identifier} status`, async () =>
      (await fetchTeamStates(issue.team)).map((s) => ({
        key: s.id,
        label: s.name,
        detail: s.name === issue.state.name ? "current" : "",
        run: () => (s.name === issue.state.name ? undefined : moveToState(issue, s)),
      })),
    );

  /** Rows that make a project with the typed name, my usual team first; none when a project already has it. */
  const createRows = (data: SetupData, typed: string): PaletteItem[] => {
    const name = titled(typed);
    if (!name || data.teams.some((t) => t.projects.some((p) => p.toLowerCase() === name.toLowerCase()))) return [];
    const usual = usualTeam();
    const mine = new Set(configuredProjects().map((p) => p.team));
    const rank = (key: string) => (key === usual ? 0 : mine.has(key) ? 1 : 2);
    return data.teams
      .toSorted((a, b) => rank(a.key) - rank(b.key))
      .slice(0, 4)
      .map((t) => ({
        key: `create-${t.key}`,
        label: `Create "${name}"`,
        detail: `new in ${t.name}`,
        run: () => void confirmRepo({ team: t.key, teamName: t.name, project: name, open: 0, done: 0, started: 0, repos: [] }, `${t.key} / ${name}`, true),
      }));
  };

  /** Step 1 of adding a project: the palette lists teams and projects not yet configured, the ones with my issues first. A name that isn't there can be created. */
  const addProject = () => {
    let data: SetupData | undefined;
    return openPicker("teams and projects", "add project", async () => {
      data = await fetchSetupData();
      const configured = configuredProjects();
      const have = new Set(configured.map(pickKey));
      const recs = recommend(data);
      const rows = [...groupByTeam(recs), ...browseAll(data, recs)].filter((p, i, a) => !have.has(pickKey(p)) && a.findIndex((o) => pickKey(o) === pickKey(p)) === i);
      // A team row reads "rest of team" when one of its projects is already configured, "whole team" otherwise.
      const projectTeams = new Set(configured.filter((p) => p.project).map((p) => p.team));
      const totals = teamTotals(recs, have);
      return rows.map((p) => {
        // A team row counts what it would take: its team's issues outside configured projects.
        const n = p.project ? p : (totals.get(p.team) ?? p);
        return {
          key: pickKey(p),
          label: pickLabel(p, projectTeams),
          detail: n.open || n.done ? `${n.open} open${n.done ? ` · ${n.done} done in 30d` : ""}` : p.teamName,
          run: () => void confirmRepo(p, pickLabel(p, projectTeams)),
        };
      });
    }, (typed) => (data ? createRows(data, typed) : []));
  };

  /** Step 2: find the pick's folder (its PRs' clone, else a repo or plain folder named like it) or offer a new one, then confirm it and the session. */
  const confirmRepo = async (p: Pick, label: string, isNew = false) => {
    say("Looking for its folder…", "cyan");
    const found = suggestRepo(p, await findPlaces([p]));
    // A project that doesn't exist yet has no history: only a folder with its exact name is likely its own.
    const suggested = isNew && found && slugOf(basename(found.path)) !== slugOf(p.project!) ? undefined : found;
    const canClone = !!findBin("gh");
    // A repo its PRs came from but isn't here: left empty, so `c` clones it.
    const path = suggested?.path ?? (canClone && p.repos[0] ? "" : newProjectFolder(p.project ?? p.teamName));
    setFlash(null);
    setAdding({ pick: p, label, isNew, repo: draftOf(path), session: draftOf(p.project ?? p.teamName), field: "repo", suggested, canClone });
    setMode("add");
  };

  // A folder to create may already be a repo of mine on GitHub: then it's cloned, and the modal says so.
  const newFolder = adding?.canClone && folderPlan(adding).kind === "create" ? basename(cleanPath(adding.repo.text)) : undefined;
  useEffect(() => {
    if (!newFolder) return;
    let live = true;
    const timer = setTimeout(() => {
      // A failed check says nothing here; enter checks again and shows the error.
      myRepo(newFolder).then((repo) => live && setAdding((cur) => cur && { ...cur, remote: { name: newFolder, repo } }), () => {});
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [newFolder]);

  /** Creates what's missing and writes the project to config.json; issues in it show up on the next render, no refetch needed. */
  const saveAdded = async (a: AddProject) => {
    const plan = folderPlan(a);
    const session = a.session.text.trim();
    if (plan.kind === "invalid") return (setAdding({ ...a, field: "repo" }), say("No folder at that path", "red"));
    if (!session) return (setAdding({ ...a, field: "session" }), say("Needs a Rex session label", "red"));
    // Kept for a retry: once the folder exists, the default would be off.
    const github = wantsGithub(a, plan);
    const step = (busy: string) => setAdding((cur) => cur && { ...cur, busy });
    setAdding({ ...a, github, busy: "Saving…" });
    try {
      const { config: next } = await addNewProject({ pick: a.pick, isNew: a.isNew, repo: a.repo.text, session, github }, step);
      setConfig(next);
      setAdding(null);
      setMode("normal");
      say(`Added ${a.label} · session ${session}`, "green");
      if (plan.kind !== "create") return;
      // Just made: on to its issues, or to writing the first one.
      setProject(session);
      setIssueCursor(1);
      if (a.pick.open) return setTab(a.pick.started ? "issues" : "backlog");
      setFeedback(null);
      setNote(emptyDraft);
      setCaptureStart(next.captureAutoStart);
      setCaptureTarget(session);
      setMentionCursor(0);
      setMode("capture");
    } catch (e) {
      setAdding((cur) => cur && { ...cur, busy: undefined });
      say((e as Error).message, "red");
    }
  };

  const paletteItems = useMemo<PaletteItem[]>(
    () => pick ? pick.items : [
      ...shownTree.map((s) => ({ key: s.sessionId, label: s.label, detail: "session", run: () => jump(s.sessionId) })),
      ...shownTree.flatMap((s) =>
        s.windows.map((w) => ({ key: w.windowId, label: windowName(w), detail: `tab · ${s.label}`, run: () => jump(s.sessionId, w.windowId) })),
      ),
      ...shownIssues.flatMap((i) => [i, ...i.children]).map((i) => ({ key: i.id, label: `${i.identifier} ${i.title}`, detail: i.state.name, run: () => void openIssue(i, "tab") })),
      // Last, so an empty query still starts on the sessions.
      { key: "captain", label: "Captain", detail: "relays between you and your agents", run: captain },
      { key: "add-project", label: "Add a project", detail: "settings", run: () => void addProject() },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownTree, shownIssues, agents, pick],
  );
  const paletteMatches = useMemo(() => {
    const create = pick?.create?.(query) ?? [];
    const found = filterItems(paletteItems, query);
    // The palette shows 12: the create rows stay in view below the matches.
    return create.length ? [...found.slice(0, 12 - create.length), ...create] : found;
  }, [paletteItems, query, pick]);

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
      if (input === "y" && confirm) confirm.onYes ? confirm.onYes() : void run(confirm.label, confirm.run);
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

    if (mode === "keys") {
      const max = keysMaxScroll(width, listHeight, keysQuery);
      if (key.downArrow || (!keysTyping && input === "j")) return setKeysScroll((s) => Math.min(max, s + 1));
      if (key.upArrow || (!keysTyping && input === "k")) return setKeysScroll((s) => Math.max(0, s - 1));
      if (keysTyping) {
        if (key.escape) return (setKeysQuery(""), setKeysTyping(false), setKeysScroll(0));
        if (key.return) return setKeysTyping(false);
        if (key.backspace || key.delete) return (setKeysQuery((q) => q.slice(0, -1)), setKeysScroll(0));
        if (input && !key.ctrl && !key.meta) (setKeysQuery((q) => q + input), setKeysScroll(0));
        return;
      }
      if (input === "/") return setKeysTyping(true);
      if (key.escape && keysQuery) return (setKeysQuery(""), setKeysScroll(0));
      if (key.escape || input === "?" || input === "q") setMode("normal");
      return;
    }

    if (mode === "detail") {
      const max = Math.max(0, detailLines.length - listHeight);
      const page = Math.max(1, listHeight - 2);
      if (key.downArrow || input === "j") return setDetailScroll((s) => Math.min(max, s + 1));
      if (key.upArrow || input === "k") return setDetailScroll((s) => Math.max(0, s - 1));
      if (input === " " || key.pageDown) return setDetailScroll((s) => Math.min(max, s + page));
      if (key.pageUp) return setDetailScroll((s) => Math.max(0, s - page));
      if (input === "o" && detail) return void openUrl(detail.issue.url);
      if (key.return && detail) return (setMode("normal"), setDetail(null), openIssue(detail.issue, "tab"));
      if (key.escape || input === "i" || input === "q") return (setMode("normal"), setDetail(null));
      return;
    }

    if (mode === "capture") {
      if (key.escape) return (setNote(emptyDraft), setMode("normal"));
      if (feedback && key.return) {
        const text = note.text.trim();
        setNote(emptyDraft);
        setMode("normal");
        if (text) void capture(text, null, false, feedback);
        return;
      }
      // Feedback's target is locked: no @ menu, start toggle or clearing it.
      if (feedback && key.tab) return;
      const mention = feedback ? null : mentionAt(note, captureProjects);
      if (mention?.matches.length) {
        const n = mention.matches.length;
        if (key.upArrow) return setMentionCursor((c) => (c + n - 1) % n);
        if (key.downArrow) return setMentionCursor((c) => (c + 1) % n);
        if (key.tab || key.return) {
          // The picked project becomes the target; the @query leaves the note.
          setCaptureTarget(mention.matches[Math.min(mentionCursor, n - 1)]!);
          setMentionCursor(0);
          return setNote(dropMention(note, mention.at));
        }
      }
      if (key.tab) return setCaptureStart((s) => !s);
      if (key.return) {
        const text = note.text.trim();
        setNote(emptyDraft);
        setMode("normal");
        if (text) void capture(text, captureTarget, captureStart);
        return;
      }
      // Backspace at the very start clears the project back to auto.
      if ((key.backspace || key.delete) && note.caret === 0 && captureTarget && !feedback) return setCaptureTarget(null);
      const next = editDraft(note, input, key);
      if (next) {
        setNote(next);
        setMentionCursor(0);
      }
      return;
    }

    if (mode === "add" && adding) {
      const a = adding;
      if (a.busy) return;
      if (key.escape) return (setAdding(null), setMode("normal"));
      if (key.return) return void saveAdded(a);
      // In the folder field tab completes; it moves on to the session only once there's nothing half-typed.
      if (key.tab) {
        // The suggested new folder is a whole name, not a prefix of a neighbor's.
        if (a.field === "repo" && !isRepo(a.repo.text) && a.repo.text !== newProjectFolder(a.pick.project ?? a.pick.teamName)) {
          const done = completePath(a.repo.text);
          if (done !== a.repo.text) return setAdding({ ...a, repo: draftOf(done) });
          if (a.repo.text.trim() && folderPlan(a).kind === "invalid") return;
        }
        const fields: AddProject["field"][] = canToggleGithub(a) ? ["repo", "github", "session"] : ["repo", "session"];
        return setAdding({ ...a, field: fields[(fields.indexOf(a.field) + (key.shift ? fields.length - 1 : 1)) % fields.length]! });
      }
      if (a.field === "github") {
        if (input === " " || key.leftArrow || key.rightArrow) setAdding({ ...a, github: !wantsGithub(a) });
        return;
      }
      const gh = cloneableRepo(a);
      if (a.field === "repo" && gh && input === "c") {
        say(`Cloning ${gh} into ${cloneTarget(gh)}…`, "cyan");
        return void cloneRepo(gh).then(
          (path) => (setAdding((cur) => cur && { ...cur, repo: draftOf(path), suggested: { path, source: "cloned" } }), say(`Cloned ${gh}`, "green")),
          (e: Error) => say(e.message, "red"),
        );
      }
      const next = editDraft(a[a.field], input, key);
      if (next) setAdding({ ...a, [a.field]: next });
      return;
    }

    if (mode === "setting") {
      if (key.escape) return (setSettingEdit(null), setMode("normal"));
      if (key.return) {
        if (settingEdit) saveClaudePath(settingEdit.text);
        return (setSettingEdit(null), setMode("normal"));
      }
      const next = settingEdit && editDraft(settingEdit, input, key);
      if (next) setSettingEdit(next);
      return;
    }

    if (mode === "palette" || mode === "filter") {
      const setText = mode === "palette" ? setQuery : setFilter;
      if (key.escape) {
        if (mode === "filter") setFilter("");
        setPick(null);
        return setMode("normal");
      }
      if (key.return) {
        // Reset first: a run that opens another mode (add project's repo step) sets it after this.
        setPick(null);
        setMode("normal");
        if (mode === "palette") paletteMatches[paletteCursor]?.run();
        return;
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
    if (input === "U" && update && onUpgrade && !fromSource) return (onUpgrade(), exit());
    if (input === "?") return (setKeysScroll(0), setKeysQuery(""), setKeysTyping(false), setMode("keys"));
    if (input === "n") {
      setFeedback(null);
      // After a failure, reopen the failed note as it was sent, once.
      if (failedCapture && !failedCapture.feedback) {
        setNote({ text: failedCapture.text, caret: failedCapture.text.length });
        setCaptureStart(failedCapture.start);
        setCaptureTarget(failedCapture.target);
        setFailedCapture(null);
      } else {
        setCaptureStart(config.captureAutoStart);
        setCaptureTarget(project && captureProjects.includes(project) ? project : null);
      }
      setMentionCursor(0);
      return setMode("capture");
    }
    if (input === "f") {
      const fb = config.feedback;
      const endpoint = fb ? null : feedbackEndpoint(config);
      // feedbackUrl: false turns f off.
      if (!fb && !endpoint) return;
      if (failedCapture?.feedback) {
        setNote({ text: failedCapture.text, caret: failedCapture.text.length });
        setFeedback(failedCapture.feedback);
        setFailedCapture(null);
      } else {
        const context = feedbackContext(config, tab, columns, termRows);
        if (fb) setFeedback({ target: fb.project ? `${fb.team} / ${fb.project}` : fb.team, context });
        else setFeedback({ target: endpoint === FEEDBACK_URL ? "alto's maintainer" : (URL.parse(endpoint!)?.host ?? endpoint!), endpoint: endpoint!, context });
      }
      return setMode("capture");
    }
    if (input === "0") return captain();
    if (/^[1-7]$/.test(input)) return switchTab(TABS[Number(input) - 1]!);
    if (key.tab) return switchTab(TABS[(TABS.indexOf(tab) + (key.shift ? TABS.length - 1 : 1)) % TABS.length]!);
    if (input === "g") {
      setPick(null);
      setQuery("");
      setPaletteCursor(0);
      return setMode("palette");
    }
    if (input === "p") return (say("Jump to session: press 1-9", "cyan"), setMode("jump"));
    if (input === "r") {
      const note = { text: "Refreshing…", color: muted };
      setFlash(note);
      void Promise.allSettled([
        refreshIssues(),
        refreshTree(),
        tab === "issues" && issuesScope === "cycle" && refreshCycle(),
        tab === "today" && refreshToday(),
        tab === "stats" && refreshStats(),
        tab === "log" && loadPeriodLog(logPeriod),
      ]).then(() => setFlash((f) => (f === note ? null : f))); // keep any message a refresh flashed since
      return;
    }

    const down = key.downArrow || input === "j";
    const up = key.upArrow || input === "k";

    if (tab === "settings") {
      if (down) return setSettingsCursor((c) => Math.min(settingRows.length - 1, c + 1));
      if (up) return setSettingsCursor((c) => Math.max(0, c - 1));
      const row = settingRows[settingsCursor];
      if (row?.id === "claude" && (key.return || input === "e")) {
        setSettingEdit(draftOf(config.claudePath === "claude" ? "" : config.claudePath));
        return setMode("setting");
      }
      if (key.leftArrow || input === "h") return cycleSetting(-1);
      if (key.rightArrow || input === "l" || key.return || input === " ") return cycleSetting(1);
      if (input === "a") return void addProject();
      return;
    }

    if (tab === "stats") {
      if (down) return setStatsCursor((c) => Math.min(sRows.length - 1, c + 1));
      if (up) return setStatsCursor((c) => Math.max(0, c - 1));
      if (input === "m" || input === "M") {
        const i = METRICS.findIndex((m) => m.id === statsMetric);
        setStatsMetric(METRICS[(i + (input === "M" ? METRICS.length - 1 : 1)) % METRICS.length]!.id);
        return setStatsCursor(0);
      }
      if (input === "s") return (setStatsGroup((g) => (g === "issue" ? "project" : "issue")), setStatsCursor(0));
      if (input === "c") return setStatsChart((v) => !v);
      if (key.leftArrow || key.rightArrow || input === "h" || input === "l") {
        const i = RANGES.findIndex((r) => r.id === statsRange);
        setStatsRange(RANGES[(i + (key.leftArrow || input === "h" ? -1 : 1) + RANGES.length) % RANGES.length]!.id);
        return setStatsCursor(0);
      }
      const row = sRows[statsCursor];
      if (!row?.issue) return;
      if (input === "o") return void openUrl(row.issue.url);
      if (key.return) return void openIssue(row.issue, "tab");
      if (input === "S") return void openIssue(row.issue, "split");
      return;
    }

    if (tab === "log") {
      if (key.leftArrow || key.rightArrow || input === "h" || input === "l") {
        const next = LOG_KINDS[(LOG_KINDS.indexOf(logPeriod.kind) + (key.leftArrow || input === "h" ? 2 : 1)) % 3]!;
        // Anchor on today when the current period holds it, else on the period's first day.
        const now = new Date();
        return setLogPeriod(periodOf(next, logPeriod.start <= now && now < logPeriod.end ? now : logPeriod.start));
      }
      if (input === "[") return setLogPeriod((p) => shiftPeriod(p, -1));
      if (input === "]") {
        const next = shiftPeriod(logPeriod, 1);
        return next.start > new Date() ? say("That hasn't happened yet", "yellow") : setLogPeriod(next);
      }
      if (input === "R") return void loadPeriodLog(logPeriod, true);
      if (input === "D") return logPeriod.kind === "day" ? void loadPeriodLog(logPeriod, true, true) : say("Sign-off works on a day", "yellow");
      if (down) return setLogScroll((s) => s + 1);
      if (up) return setLogScroll((s) => Math.max(0, s - 1));
      return;
    }

    if (tab === "today") {
      const moveToday = (delta: number) =>
        setTodayCursor((c) => {
          let n = c;
          do n += delta;
          while (n >= 0 && n < dRows.length && dRows[n]!.kind === "group");
          return n < 0 || n >= dRows.length ? c : n;
        });
      if (key.leftArrow || key.rightArrow || input === "h" || input === "l") return setTodayView(todayView === "brief" ? "list" : "brief");
      if (input === "R") return void rewriteBrief();
      if (todayView === "brief") {
        if (down) return setBriefScroll((s) => s + 1);
        if (up) return setBriefScroll((s) => Math.max(0, s - 1));
        return;
      }
      // Using the list keeps it open, so the brief landing doesn't swap it out mid-read.
      if (!todayChoice) setTodayView("list");
      if (down) return moveToday(1);
      if (up) return moveToday(-1);
      const row = dRows[todayCursor];
      if (!row || row.kind === "group") return;
      if (row.kind === "pr" && (input === "o" || key.return)) return void openPr(row.pr.url, row.pr.issue);
      if (input === "o" && row.kind === "issue") return void openUrl(row.issue.url);
      if (input === "i" && row.kind === "issue") return showDetail(row.issue);
      if (row.kind === "issue" && key.return) return void openIssue(row.issue, "tab");
      if (row.kind === "issue" && input === "S") return void openIssue(row.issue, "split");
      return;
    }

    if (input === "Z" && (tab === "issues" || tab === "backlog" || tab === "sessions")) return setShowPaused((v) => !v);

    if (input === "F" && (tab === "issues" || tab === "backlog") && !cycleScope) return (setSubsOnly((v) => !v), setIssueCursor(1));

    if (input === "v" && tab === "issues") {
      if (!hasCycle && cycle) return say("None of your teams has a cycle running", "yellow");
      return (setIssuesScope((s) => (s === "cycle" ? "mine" : "cycle")), setIssueCursor(1));
    }

    if (input === "v" && tab === "backlog") {
      const next = BACKLOG_SCOPES[(BACKLOG_SCOPES.findIndex((s) => s.id === backlogScope) + 1) % BACKLOG_SCOPES.length]!;
      setBacklogScope(next.id);
      setMarked(new Set());
      return setIssueCursor(1);
    }

    if (tab !== "sessions") {
      if (down) return moveIssue(1);
      if (up) return moveIssue(-1);
      if (key.leftArrow || key.rightArrow || input === "h" || input === "l") return cycleProject(key.leftArrow || input === "h" ? -1 : 1);
      if (input === "/") return setMode("filter");
      if (key.escape && marked.size) return setMarked(new Set());
      if (key.escape && filter) return setFilter("");
      if (marked.size && key.return) return void openMarked("tab");
      if (marked.size && input === "S") return void openMarked("split");
      if (marked.size && input === "b") return void openMarked("tab", true);
      if (!selectedIssue) return;
      if (input === "x") return toggleMarked(selectedIssue.identifier);
      if (key.return) return openIssue(selectedIssue, "tab");
      if (input === "S") return openIssue(selectedIssue, "split");
      if (input === "b") return openIssue(selectedIssue, "tab", false);
      if (input === "A") return pickAgent(selectedIssue);
      if (input === " " || input === "e") return toggleExpanded();
      if (input === "o") return void openUrl(selectedIssue.url);
      if (input === "i") return showDetail(selectedIssue);
      if (input === "P") return void pickProject(selectedIssue);
      if (input === "s") return void pickStatus(selectedIssue);
      if (input === "z") return togglePause(selectedIssue);
      if (input === "X") return closeAndClean(selectedIssue.identifier);
      if (input === "O") {
        const pr = selectedIssue.prUrls[0];
        return pr ? void openPr(pr, selectedIssue.identifier) : say(`${selectedIssue.identifier} has no linked PR`, "yellow");
      }
      if (input === "C") return fixConflicts(selectedIssue);
      if (input === "M") {
        const land = issueLand(selectedIssue, config);
        if (land.mode === "local") return landSelected(selectedIssue);
        // An issue in a folder of repos can have a PR in each repo: merge them all.
        const prs = selectedIssue.prUrls;
        if (!prs.length) return say(noPrMessage(selectedIssue.identifier, land), "yellow");
        const id = selectedIssue.identifier;
        setConfirm({
          message: prs.length > 1 ? `Merge ${id}'s ${prs.length} PRs (${prs.map(prLabel).join(", ")})?` : `Merge ${id}'s PR #${prs[0]!.split("/").pop()}?`,
          label: `Merging ${id}'s PR${prs.length > 1 ? "s" : ""}`,
          run: async () => {
            const warning = await mergePRs(prs);
            void refreshIssues();
            return warning;
          },
        });
        return setMode("confirm");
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
    if (input === "W") return cleanStale();
    if (key.leftArrow || key.rightArrow || input === "h" || input === "l") {
      const options = [null, ...sessionLabels];
      const i = Math.max(0, options.indexOf(sessionFilter));
      setSessionFilter(options[(i + (key.leftArrow || input === "h" ? -1 : 1) + options.length) % options.length]!);
      return setTreeCursor(0);
    }
    if (!row || row.kind === "group") return;
    if (row.kind === "paused") {
      if (key.return) return void openIssue(row.issue, "tab");
      if (input === "S") return void openIssue(row.issue, "split");
      if (input === "z") return togglePause(row.issue);
      if (input === "X") return closeAndClean(row.issue.identifier);
      if (input === "o") return void openUrl(row.issue.url);
      if (input === "i") return showDetail(row.issue);
      return;
    }
    if (row.kind === "worktree") {
      if (input !== "x" && input !== "X") return;
      const w = row.worktree;
      const loses = [w.dirty && `${w.dirty} uncommitted file${w.dirty > 1 ? "s" : ""} will be lost`, w.ahead && w.branch && `branch ${w.branch} is kept`].filter(Boolean);
      setConfirm({
        message: `Remove worktree ${w.name}?${loses.length ? ` ${loses.join("; ")}.` : ""}`,
        label: `Removing ${w.name}`,
        run: async () => {
          const msg = await removeStaleWorktree(config, w, treeRef.current);
          setStale((prev) => prev.filter((x) => x.path !== w.path));
          return msg;
        },
      });
      return setMode("confirm");
    }
    if (input === "z" && row.kind !== "session") {
      // A split tab's row stands for the whole tab; pause one of its panes instead.
      const block = row.kind === "block" ? row.block : row.window.blocks.length === 1 ? row.window.blocks[0] : undefined;
      const pane = issueOf(block);
      if (!pane) return say(block ? "Only issue agents can be paused" : "Pick a pane in this tab to pause", "yellow");
      if (!pane.issue) return say(`${pane.identifier} isn't in your open issues`, "yellow");
      return togglePause(pane.issue);
    }
    if (input === "X" && row.kind !== "session") {
      const block = row.kind === "block" ? row.block : row.window.blocks.length === 1 ? row.window.blocks[0] : undefined;
      const pane = issueOf(block);
      if (!pane) return say(block ? "Only issue agents can be closed and cleaned up" : "Pick a pane in this tab", "yellow");
      return closeAndClean(pane.identifier);
    }
    if (key.return) {
      if (row.kind === "session") return void jump(row.session.sessionId, undefined, undefined, `Jumping to ${row.session.label}`);
      if (row.kind === "window") return void jump(row.session.sessionId, row.window.windowId);
      return void jump(row.session.sessionId, row.window.windowId, row.block.blockId);
    }
    if (input === "i" && row.kind !== "session") {
      const issue = issueOf(row.kind === "window" ? primaryBlock(row.window) : row.block)?.issue;
      return issue ? showDetail(issue) : say("No open issue for this pane", "yellow");
    }
    if (input === "o" && row.kind !== "session") {
      const block = row.kind === "window" ? primaryBlock(row.window) : row.block;
      const dev = devOf(block);
      if (dev) return void (dev.ready ? openUrl(dev.url) : (say(`Local app at :${dev.port} is still starting`, "yellow"), openUrl(dev.url)));
      const url = issueOf(block)?.issue?.url;
      return url ? void openUrl(url) : say("No local app or issue for this pane", "yellow");
    }
    if (input === "x" && row.kind !== "session") {
      const isSelf = (row.kind === "block" ? [row.block] : row.window.blocks).some((b) => b.blockId === rex.currentBlock());
      if (isSelf) return say("That's alto's own pane", "yellow");
      setConfirm({
        message: row.kind === "window" ? `Close tab "${windowName(row.window)}"?` : `Close pane "${blockName(row.block)}"?`,
        label: "Closing",
        run: () => (row.kind === "window" ? rex.closeWindow(row.session.sessionId, row.window.windowId) : rex.closeBlock(row.session.sessionId, row.block.blockId)),
      });
      return setMode("confirm");
    }
  });

  // Phone-width terminals (Rex over Tailscale, ~45 cols) get a compact layout: a one-line header,
  // and Issues/Sessions rows of just ID, title and agent icon. Other views keep the 60-col floor.
  const compact = columns - 2 < COMPACT_W;
  const width = Math.max(60, columns - 2);
  const listWidth = compact ? Math.max(20, columns - 2) : width;
  // The full header is 4 lines (tabs, rule, chips, hint); compact is 1.
  const listHeight = Math.max(5, termRows - 12 + (compact ? 3 : 0) - (update ? 1 : 0) - (configError ? 1 : 0) - (telemetryNotice?.length ?? 0));
  const working = shownAgents.filter((a) => a.block?.status?.state === "working").length;
  const blocked = shownAgents.filter((a) => a.block?.status?.state === "blocked").length;
  const treeRow = tRows[treeCursor];
  const detailLines = detail?.text ? briefLines(detail.text, width - 4) : [];
  // "scope Mine · v Cycle 12, 4d left": the scope shown, then what v switches to. On Issues, only for teams with a cycle running.
  // With a project chip picked, only its teams' cycles: "Cycle 40, 2d left", not every team's.
  const chipTeams = project ? new Set(tabIssues.filter((i) => projectOf(i) === project).map((i) => i.team)) : undefined;
  const chipCycles = cycle?.cycles.filter((c) => !chipTeams || chipTeams.has(c.team)) ?? [];
  const cycleName = chipCycles.length ? cycleLabel(chipCycles) : cycle?.cycles.length ? cycleLabel(cycle.cycles) : "Cycle";
  const backlogAt = BACKLOG_SCOPES.findIndex((s) => s.id === backlogScope);
  const scopeChip =
    tab === "backlog"
      ? [BACKLOG_SCOPES[backlogAt]!.label, BACKLOG_SCOPES[(backlogAt + 1) % BACKLOG_SCOPES.length]!.label]
      : tab === "issues" && (hasCycle || (issuesScope === "cycle" && !cycle))
        ? cycleScope ? [cycleName, "Mine"] : ["Mine", cycleName]
        : undefined;

  // With a project chip picked, the column shows each issue's Linear project instead, when a team scope has any.
  const columnOf = project ? (i: Issue) => teamProjectOf(i) ?? "" : scopeOf;
  const issueCols = issueColumns(iRows, listWidth, {
    projectOf: columnOf,
    showProject: !project || visibleIssues.some((i) => teamProjectOf(i)),
    showAssignee: cycleScope || (tab === "backlog" && backlogScope !== "mine"),
  });

  return (
    <Box flexDirection="column" paddingX={1} height={termRows}>
      <Header
        tabs={TABS.map((t) => ({ id: t, label: t[0]!.toUpperCase() + t.slice(1) }))}
        tab={tab}
        width={width}
        compact={compact}
        issuesScope={cycleScope ? cycleName : undefined}
        counts={[
          { glyph: "●", n: working, label: "working", color: "yellow" },
          { glyph: "◆", n: blocked, label: "need input", color: "magenta" },
          { glyph: "+", n: capturing, label: "creating", color: "cyan" },
        ]}
        chips={tab === "settings" ? undefined : tab === "stats" ? RANGES.map((r) => r.label) : tab === "log" ? ["Day", "Week", "Month"] : tab === "today" ? (config.demoMode ? ["List"] : ["Brief", "List"]) : tab === "sessions" ? ["All", ...sessionLabels] : ["All", ...projects]}
        chip={tab === "stats" ? RANGES.find((r) => r.id === statsRange)!.label : tab === "log" ? logPeriod.kind[0]!.toUpperCase() + logPeriod.kind.slice(1) : tab === "today" ? (todayView === "brief" ? "Brief" : "List") : tab === "sessions" ? (sessionFilter ?? "All") : (project ?? "All")}
        chipsRight={
          tab === "stats" ? (
            <Text dimColor>
              by <Text color={muted}>{statsGroup}</Text> · s{"   "}chart <Text color={muted}>{statsChart ? "on" : "off"}</Text> · c
            </Text>
          ) : tab === "issues" || tab === "backlog" ? (
            <Text>
              {subsOnly && !cycleScope && <Text color={muted}>Sub-issues only · F{scopeChip ? "   " : ""}</Text>}
              {/* "scope" tells it from the project chips, which also start at All. */}
              {scopeChip && (
                <Text>
                  <Text dimColor>scope </Text>
                  <Text color={muted}>{scopeChip[0]}</Text>
                  <Text dimColor> · v {scopeChip[1]}</Text>
                </Text>
              )}
            </Text>
          ) : tab === "sessions" && (
            <Text dimColor>
              {claudeOnly && <Text color={muted}>Claude only · c  </Text>}
              by <Text color={muted}>{sessionsBy}</Text> · s
            </Text>
          )
        }
        hint={
          tab === "settings"
            ? `Saved to ${CONFIG_PATH.replace(homedir(), "~")} · j/k setting · ←→ / enter change · a add project`
            : tab === "stats"
            ? stats
              ? "←→ range · m metric · s group · c chart · enter launch · o open"
              : "Reading Claude transcripts…"
            : tab === "log"
            ? [
                logPeriod.label,
                logStatus ||
                  (logEntry
                    ? `${logEntry.style === "editorial" ? "signed off" : "written"} ${logEntry.writtenAt.toLocaleString("en-US", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}${logStale ? " · new activity" : ""}`
                    : ""),
                `[ ] prev/next · ←→ day/week/month · R rewrite${logPeriod.kind === "day" ? " · D sign off" : ""}`,
              ]
                .filter(Boolean)
                .join(" · ")
            : tab === "today"
            ? todayView === "brief"
              ? briefWriting
                ? "Writing today's brief…"
                : brief
                  ? `written ${brief.writtenAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · j/k scroll · R rewrite · ←→ list`
                  : "Gathering Linear + GitHub…"
              : today
                ? `${briefWriting ? "Writing today's brief… · " : ""}${todaySummary(dRows)} · enter launch · i details · o open · ←→ brief`
                : "Loading…"
            : tab === "sessions"
            ? `${sessionFilter ?? `${shownTree.length} sessions`} · enter jump · ←→ session · s group · c Claude only · i details · x close · z pause · ? keys`
            : cycleScope && !cycle
              ? "Loading the cycle…"
            : loading || (tab === "backlog" && !backlogLoaded && backlogScope !== "mine")
              ? "Loading Linear…"
              : marked.size
              ? `${marked.size} marked · enter launch all · S split all · b background all · x unmark · esc clear`
              : cycleScope
              ? `${visibleIssues.length} in the cycle${filter ? ` matching "${filter}"` : ""} · enter take and launch · b take, background · x mark · v mine · / filter · ←→ project · space expand · S split · i details · o open · ? keys`
              : `${visibleIssues.length} issues${filter ? ` matching "${filter}"` : ""} · enter launch · / filter · ←→ project${scopeChip ? " · v scope" : ""} · space expand · F subs only · S split · b background · x mark · z pause · i details · o open · O PR · P move · ? keys`
        }
      />
      <Box flexDirection="column" height={listHeight} marginTop={1}>
        {mode === "detail" && detail ? (
          <BriefView lines={detailLines} offset={detailScroll} height={listHeight} status={detail.error ?? `Loading ${detail.issue.identifier}…`} />
        ) : mode === "add" && adding ? (
          <AddProjectModal add={adding} width={Math.min(width, 100)} />
        ) : mode === "capture" ? (
          <CaptureModal draft={note} target={captureTarget} projects={captureProjects} cursor={mentionCursor} start={captureStart} width={Math.min(width, 100)} feedback={feedback ?? undefined} />
        ) : mode === "keys" ? (
          <KeysOverlay tab={tab} width={width} height={listHeight} offset={keysScroll} query={keysQuery} typing={keysTyping} />
        ) : mode === "palette" ? (
          <Palette prompt={pick?.prompt} query={query} items={paletteMatches} cursor={paletteCursor} width={Math.min(width, 100)} />
        ) : tab === "settings" ? (
          <SettingsView rows={settingRows} cursor={settingsCursor} width={width} projects={config.projects} editing={mode === "setting" ? settingEdit : null} />
        ) : tab === "stats" ? (
          <StatsView
            stats={stats}
            rows={sRows}
            metric={statsMetric}
            group={statsGroup}
            showChart={statsChart}
            cursor={statsCursor}
            height={listHeight}
            width={width}
            status="Reading Claude transcripts… (first run takes a few seconds)"
          />
        ) : tab === "log" ? (
          <BriefView
            lines={logEntry ? briefLines(logEntry.text, width - 4) : []}
            offset={logScroll}
            height={listHeight}
            status={logStatus || "No log yet"}
          />
        ) : tab === "today" && todayView === "brief" ? (
          <BriefView
            lines={brief ? briefLines(brief.text, width - 4) : []}
            offset={briefScroll}
            height={listHeight}
            status={briefWriting ? "Writing today's brief… (about a minute; cached for the day)" : "Gathering Linear + GitHub…"}
          />
        ) : tab === "today" ? (
          <TodayView rows={dRows} cursor={todayCursor} height={listHeight} width={width} agents={agents} projectOf={projectOf} status={today ? "Nothing on deck" : "Gathering Linear + GitHub…"} />
        ) : tab !== "sessions" ? (
          <IssuesList rows={iRows} cursor={issueCursor} height={listHeight} width={listWidth} agents={agents} projectOf={columnOf} cols={issueCols} expanded={expanded} icons={config.groupIcons} marked={marked} compact={compact} />
        ) : (
          <SessionsTree rows={tRows} cursor={treeCursor} height={listHeight} width={listWidth} showSession={!sessionFilter} issueOf={issueOf} devOf={devServers.length ? devOf : undefined} icons={config.groupIcons} compact={compact} />
        )}
      </Box>
      {/* Compact: capped at 3 lines (+ border), since footer text wraps at phone width. */}
      <Box borderStyle="single" borderLeft={false} borderRight={false} borderBottom={false} borderColor={muted} flexDirection="column" height={compact ? 4 : undefined} overflow="hidden">
        {tab === "settings" ? (
          <SettingsFooter row={settingRows[settingsCursor]} />
        ) : tab === "stats" ? (
          <StatsFooter row={sRows[statsCursor]} />
        ) : tab === "log" ? (
          <Text color={muted}>{logCounts ? countsLine(logCounts) : " "}</Text>
        ) : tab === "today" ? (
          (() => {
            const row = dRows[todayCursor];
            if (row?.kind === "issue")
              return <IssueFooter issue={row.issue} agent={agents.get(row.issue.identifier)} project={scopeOf(row.issue)} />;
            if (row?.kind === "pr")
              return (
                <Box flexDirection="column">
                  <Text bold>{row.pr.title}</Text>
                  <Text color={muted}>
                    {row.pr.repo}#{row.pr.number}
                    {row.pr.issue ? ` · ${row.pr.issue}` : ""} · {row.note.text}
                  </Text>
                  <Text color={muted}>{row.pr.url}</Text>
                </Box>
              );
            return <Text dimColor>Nothing selected</Text>;
          })()
        ) : tab !== "sessions" ? (
          <IssueFooter issue={selectedIssue} agent={selectedIssue && agents.get(selectedIssue.identifier)} project={selectedIssue && scopeOf(selectedIssue)} compact={compact || !issueCols.meta} />
        ) : treeRow?.kind === "paused" ? (
          <IssueFooter issue={treeRow.issue} project={treeRow.project} compact={compact} />
        ) : treeRow?.kind === "worktree" ? (
          <Text color={muted}>
            {treeRow.worktree.path}
            {treeRow.worktree.branch ? ` · ${treeRow.worktree.branch}` : " · detached"} · {treeRow.worktree.reason} · x remove
          </Text>
        ) : treeRow && treeRow.kind !== "group" ? (
          <Text color={muted}>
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
        {mode === "filter" ? (
          <Text>
            <Text color={accent}>/</Text>
            {filter}
            <Text inverse> </Text>
          </Text>
        ) : mode === "setting" ? (
          <Text dimColor wrap="truncate-end">enter save · esc cancel · empty uses claude on your PATH</Text>
        ) : mode === "confirm" && confirm ? (
          <Text color="yellow">{confirm.message} y/n</Text>
        ) : mode === "detail" ? (
          <Text dimColor wrap="truncate-end">j/k scroll · space page · enter launch · o open in Linear · esc close</Text>
        ) : flash ? (
          <Text color={flash.color}>{flash.text}</Text>
        ) : (
          <Text dimColor wrap="truncate-end">? keys · g go to · p+1-9 session · 1-7 / tab switch view · n new issue · r refresh · q quit · ctrl+0 back to alto</Text>
        )}
      </Box>
      {telemetryNotice?.map((line) => (
        <Text key={line} dimColor wrap="truncate-end">
          {line}
        </Text>
      ))}
      {configError && (
        <Text color="red" wrap="truncate-end">
          config.json: {configError}
          <Text dimColor> · using the last good config</Text>
        </Text>
      )}
      {update && (
        <Text color="yellow" wrap="truncate-end">
          {update}
          {onUpgrade && !fromSource && <Text dimColor> · U update</Text>}
        </Text>
      )}
    </Box>
  );
}
