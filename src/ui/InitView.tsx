// `alto init`: welcome (first run), check prerequisites, connect Linear, pick teams/projects, confirm repos and save,
// then (first run) launch a first agent.
import { readFileSync, statSync } from "node:fs";
import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { openUrl } from "../open.ts";
import { type Check, runChecks } from "../checks.ts";
import { AGENTS, CONFIG_PATH, configuredAgentCommand, configuredClaude, EXPERIMENTAL_AGENT_NOTE, expandHome, findBin, type LinearStyle, loadConfig, type ProjectConfig, projectFor, resolveClaude, saveConfig } from "../config.ts";
import {
  ago, browseAll, cloneRepo, cloneTarget, completePath, detectAgents, diskProjectName, diskProjects, fetchSetupData, findPlaces, installRexKeys, groupByTeam, isActive, linearConnected, teamsPossessive, type LocalRepo, type Pick,
  isFolder, isRepo, kindNote, needsAgentsFile, pathKind, pickKey, pickLabel, preselectAgent, recommend, rexKeysInstalled, saveApiKey, type SetupData, suggestRepo, tildify, teamTotals, toProject,
} from "../init.ts";
import { createProject, fetchIssues, type Issue } from "../linear.ts";
import { login } from "../linear-mcp.ts";
import { draftAgentsFile } from "../launch.ts";
import { promptTemplate } from "../prompts.ts";
import { type Draft, editDraft, emptyDraft } from "./CaptureModal.tsx";
import { accent, scrollOffset, selectedBg, truncate, muted, wrappedLines } from "./theme.tsx";
import { rexKey } from "../keys.ts";

type Step = "welcome" | "checks" | "connect" | "load" | "seed" | "pick" | "repos" | "agentsmd" | "agent" | "style" | "keys" | "first" | "done";
/** `source`: how the suggested repo was found; shown while the path is still the suggestion. */
type Entry = { pick: Pick; repo: Draft; session: Draft; suggested?: { path: string; source: string } };
/** A folder of repos with no CLAUDE.md or AGENTS.md, and whether an agent should draft one (off by default, SIDE-324). */
type AgentsOffer = { folder: string; session: string; on: boolean };

/** The two ways to connect Linear, shown as an explicit choice (SIDE-255). API key first: it's the full-featured path. */
const METHODS = [
  { id: "key", label: "API key (recommended)", note: "Full features. Paste a personal key from Linear → Settings → Security & access." },
  { id: "browser", label: "Browser sign-in", note: "For workspaces that block API keys. Goes through Linear's MCP: about 2x slower, no manual sort order or status colors." },
  { id: "signup", label: "I don't have Linear yet", note: "Opens Linear's sign-up in your browser. It's free; then sign in here." },
] as const;
const SIGNUP_URL = "https://linear.app/signup";

/** The counted steps, with the welcome's one-line note for each. Rex shortcuts only when missing; the first agent only on a first run. */
const STEPS = {
  connect: ["Connect Linear", "API key or browser sign-in"],
  pick: ["Choose teams and projects", "suggested from issues assigned to you"],
  repos: ["Point each at its repo", "found from your PRs and code folders"],
  agent: ["Choose your agent", "Claude Code; others experimental"],
  style: ["Linear workflow", "alto's rules, your own, or none"],
  keys: ["Rex shortcuts", "jump back to alto from any tab"],
  first: ["Start your first agent", ""],
} as const;
type Counted = keyof typeof STEPS;

/** The `linearStyle` choices (SIDE-267). alto's rules first: preselected on a first run. */
const STYLES = [
  { id: "alto", label: "alto's rules", note: "read the issue first, tick its checklist, comment when done, file issues tersely" },
  { id: "file", label: "My own guidelines file", note: "inlined into every agent and capture prompt instead" },
  { id: "none", label: "None", note: "your agent's own instructions (CLAUDE.md…) decide" },
] as const;
const isFile = (p: string) => !!p.trim() && !!statSync(expandHome(p.trim()), { throwIfNoEntry: false })?.isFile();
/** The file's text for the preview; empty when unreadable. */
const readText = (p: string) => {
  try {
    return isFile(p) ? readFileSync(expandHome(p.trim()), "utf8").trim() : "";
  } catch {
    return "";
  }
};
const RECHECK_MS = 2000;
/** The picker's subtitle when nothing is assigned to you yet (SIDE-325). */
const EMPTY = "Nothing assigned to you yet. Pick a team to start, n to make a project, or r after making one in Linear.";
/** Issues offered for a first agent */
const FIRST_ISSUES = 5;

const draft = (text = ""): Draft => ({ text, caret: text.length });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `width`: keep it on one line, showing the end of a long value (a path's folder), or the part around the caret while typing. */
export function Field({ d: full, on, placeholder, width }: { d: Draft; on: boolean; placeholder?: string; width?: number }) {
  const over = width !== undefined && full.text.length >= width;
  if (!on) return full.text ? <Text>{over ? `…${full.text.slice(full.text.length - width + 2)}` : full.text}</Text> : <Text dimColor>{placeholder}</Text>;
  // One cell stays free for the caret at the end.
  const from = over ? Math.max(0, full.caret - width + 1) : 0;
  const d = over ? { text: (from ? "…" : "") + full.text.slice(from ? from + 1 : 0, from + width), caret: full.caret - from } : full;
  return (
    <Text>
      {d.text.slice(0, d.caret)}
      <Text inverse>{d.text[d.caret] ?? " "}</Text>
      {d.text.slice(d.caret + 1)}
    </Text>
  );
}

/** One prerequisite. The detail wraps in its own column, not back to column 0. */
function CheckRow({ c, on, width }: { c: Check; on?: boolean; width: number }) {
  const color = c.ok ? "green" : c.required ? "red" : "yellow";
  const indent = <Box width={17} flexShrink={0} />;
  return (
    <Box flexDirection="column" width={width}>
      <Box>
        <Box width={2} flexShrink={0}>
          <Text color={accent}>{on ? "›" : " "}</Text>
        </Box>
        <Box width={2} flexShrink={0}>
          <Text color={color}>{c.ok ? "✓" : c.required ? "✗" : "!"}</Text>
        </Box>
        <Box width={13} flexShrink={0}>
          <Text bold={on}>{c.name}</Text>
        </Box>
        <Text dimColor>{c.detail}</Text>
      </Box>
      {!c.ok && c.off && (
        <Box>
          {indent}
          <Text dimColor>Off without it: {c.off}</Text>
        </Box>
      )}
      {!c.ok && c.fix && (
        <Box>
          {indent}
          <Text color={on ? accent : muted}>$ {c.fix}</Text>
        </Box>
      )}
    </Box>
  );
}

/** The passing checks on one line, and any skipped optional ones after them. */
function ChecksLine({ checks }: { checks: Check[] }) {
  const off = checks.filter((c) => !c.ok);
  return (
    <Text>
      <Text color="green">✓</Text> {checks.filter((c) => c.ok).map((c) => c.name).join(" · ")}
      {off.length > 0 && <Text color="yellow">{"  ! "}{off.map((c) => c.name).join(" · ")} skipped</Text>}
    </Text>
  );
}

function Hint({ children }: { children: string }) {
  return (
    <Box marginTop={1}>
      <Text dimColor>{children}</Text>
    </Box>
  );
}

/** What setup hands back: whether it wrote config, and whether to open alto next (launching `launch` if set). */
export type InitResult = { wrote: boolean; open?: { launch?: string } };

/**
 * `existing`: the projects already in config.json; rerunning starts from them and keeps their other settings. With
 * none, it's a first run: a welcome first and a first agent last.
 * `onFix`: called before the screen closes so the caller can run a check's fix command in the terminal, then reopen it.
 */
export function InitView({ existing, onDone, onFix }: { existing: ProjectConfig[]; onDone: (r: InitResult) => void; onFix: (cmd: string) => void }) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const width = Math.max(60, columns - 2);
  const firstRun = existing.length === 0;
  const [step, setStep] = useState<Step>(firstRun ? "welcome" : "checks");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  // checks: shown only when one fails, rechecked live so turning on Rex's Remote Control flips it to ✓
  const [checks, setChecks] = useState<Check[]>();
  const [checkCursor, setCheckCursor] = useState(0);
  const [skipped, setSkipped] = useState(false);
  /** The Claude CLI path being typed (`p` on a failing Claude Code check); null when not editing. */
  const [claudeEdit, setClaudeEdit] = useState<Draft | null>(null);
  /** Bumped when a Claude path is saved, so the agent row re-detects Claude. */
  const [claudeSaved, setClaudeSaved] = useState(0);
  const failing = (checks ?? []).filter((c) => !c.ok && (c.required || !skipped));
  const blocked = failing.some((c) => c.required);
  const checking = step === "welcome" || step === "checks";
  useEffect(() => {
    if (!checking) return;
    let live = true;
    let timer: NodeJS.Timeout;
    const tick = () =>
      void runChecks().then((cs) => {
        if (!live) return;
        setChecks(cs);
        timer = setTimeout(tick, RECHECK_MS);
      });
    tick();
    return () => ((live = false), clearTimeout(timer));
  }, [checking]);
  // All passing: on to Linear. The first check skips this screen; a fixed one shows its ✓ for a beat first.
  const shownChecks = useRef(false);
  useEffect(() => {
    if (step !== "checks" || !checks || failing.length) return;
    if (!shownChecks.current) return setStep("connect");
    const t = setTimeout(() => setStep("connect"), 900);
    return () => clearTimeout(t);
  }, [step, checks, failing.length]);
  if (step === "checks" && checks && failing.length) shownChecks.current = true;

  // connect
  const [connected, setConnected] = useState(linearConnected());
  const [viewer, setViewer] = useState<string>();
  const [key, setKey] = useState<Draft>(emptyDraft);
  const [method, setMethod] = useState(0);
  const [enteringKey, setEnteringKey] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [loginLog, setLoginLog] = useState<string[]>([]);
  const [signupOpened, setSignupOpened] = useState(false);

  // pick
  const [data, setData] = useState<SetupData>();
  const [repos, setRepos] = useState<LocalRepo[]>([]);
  const [browse, setBrowse] = useState(false);
  const [filter, setFilter] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Projects made here (SIDE-321): shown with the suggestions, and their folder when made from one on disk.
  const [created, setCreated] = useState<Pick[]>([]);
  const [madeFrom, setMadeFrom] = useState<Map<string, string>>(new Map());
  /** `n` in the picker: a name, an index into `teams`, then a confirm naming the workspace and team. */
  const [newProject, setNewProject] = useState<{ name: Draft; team: number; confirm: boolean }>();
  /** Row to move the cursor to once it's in the list */
  const jumpTo = useRef<string | undefined>(undefined);
  // seed: no suggestions, so offer a project per local repo or folder
  const [disk, setDisk] = useState<LocalRepo[]>([]);
  const [diskPicked, setDiskPicked] = useState<Set<string>>(new Set());
  const [seedTeam, setSeedTeam] = useState(0);
  const [seedConfirm, setSeedConfirm] = useState(false);
  /** Names changed with `r`, by path; `renaming` is the one being edited. Renaming in Linear later would unlink config.json. */
  const [diskNames, setDiskNames] = useState<Map<string, string>>(new Map());
  const [renaming, setRenaming] = useState<Draft>();
  const nameOf = (l: LocalRepo) => diskNames.get(l.path) ?? diskProjectName(l);

  // repos and save
  const [entries, setEntries] = useState<Entry[]>([]);
  const [field, setField] = useState<"repo" | "session">("repo");
  const offerRex = useMemo(() => !rexKeysInstalled(), []);
  const [wroteRex, setWroteRex] = useState(false);
  const [agentsOffers, setAgentsOffers] = useState<AgentsOffer[]>([]);
  const [drafting, setDrafting] = useState<string[]>([]);
  const canClone = useMemo(() => !!findBin("gh"), []);
  // The agent row (SIDE-248): presets marked installed or not; a custom command already in config.json is the last option.
  const agents = useMemo(detectAgents, [claudeSaved]);
  const customAgent = useMemo(() => {
    const cmd = configuredAgentCommand();
    return cmd && !AGENTS.some((a) => a.command === cmd) ? cmd : undefined;
  }, []);
  const [agent, setAgent] = useState(() => {
    const i = preselectAgent(agents, configuredAgentCommand());
    return i < 0 ? agents.length : i;
  });
  const agentChoices = agents.length + (customAgent ? 1 : 0);
  /** What config.json gets: the preset's command, or the custom one kept as written. */
  const agentCommand = agents[agent]?.command ?? customAgent ?? AGENTS[0].command;
  // Linear workflow: rerunning starts from config.json's choice.
  const initialStyle = useMemo(() => loadConfig().linearStyle, []);
  const [style, setStyle] = useState(() => STYLES.findIndex((x) => x.id === (typeof initialStyle === "object" ? "file" : initialStyle)));
  const [styleFile, setStyleFile] = useState(() => draft(typeof initialStyle === "object" ? initialStyle.file : ""));
  const linearStyle = (): LinearStyle => {
    const id = STYLES[style]!.id;
    return id === "file" ? { file: styleFile.text.trim() } : id;
  };
  const counted: Counted[] = ["connect", "pick", "repos", "agent", "style", ...(offerRex ? (["keys"] as const) : []), ...(firstRun ? (["first"] as const) : [])];

  // first agent
  const [firstIssues, setFirstIssues] = useState<(Issue & { session: string })[]>();

  const finish = (r: InitResult) => {
    onDone(r);
    exit();
  };

  // Setup data, plus repos Spotlight finds anywhere for the GitHub repos the issues' PRs came from.
  const fetchAll = async () => {
    const d = await fetchSetupData();
    const recs = recommend(d);
    // Picks' PR repos and names drive Spotlight; the recommended rows cover what's likely to be picked.
    const places = await findPlaces(recs);
    setData(d);
    setRepos(places);
    return { d, recs, places };
  };
  const load = () => {
    setStep("load");
    setError(undefined);
    fetchAll()
      .then(({ d, recs, places }) => {
        setSelected(new Set(existing.length ? existing.map(pickKey) : recs.filter(isActive).map(pickKey)));
        setBrowse(recs.length === 0 && existing.length === 0);
        // Nothing to suggest: offer projects made from what's on disk first.
        const fromDisk = recs.length === 0 && existing.length === 0 && d.teams.length ? diskProjects(places) : [];
        setDisk(fromDisk);
        setDiskPicked(new Set());
        setSeedConfirm(false);
        setCursor(0);
        setStep(fromDisk.length ? "seed" : "pick");
      })
      .catch((e: Error) => setError(e.message));
  };
  // `r` in the picker: picks up teams and projects made in Linear since, keeping what's picked (SIDE-325).
  const refresh = () => {
    setBusy("Refreshing from Linear…");
    fetchAll()
      .then(({ d, recs }) => {
        // Projects made here stay picked even if Linear's list hasn't caught up.
        const keys = new Set([...browseAll(d, recs), ...recs, ...existing, ...created].map(pickKey));
        setSelected((s) => new Set([...s].filter((k) => keys.has(k))));
      })
      .catch((e: Error) => setError(`Refresh: ${e.message}`))
      .finally(() => setBusy(undefined));
  };
  useEffect(() => {
    if (step === "connect" && connected) load();
  }, [step, connected]);

  const recs = useMemo(() => (data ? recommend(data) : []), [data]);
  const all = useMemo(() => (data ? browseAll(data, recs) : []), [data, recs]);
  const teamName = (team: string) => data?.teams.find((t) => t.key === team)?.name ?? team;
  const teams = useMemo(() => [...(data?.teams ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [data]);
  const cycleTeams = useMemo(() => new Set(data?.teams.filter((t) => t.cycles).map((t) => t.key)), [data]);
  const workspace = data?.workspace ?? "your workspace";
  // Configured projects, and ones made here, stay on the recommended list even when they have no recent issues.
  // Grouped by team, each team's row first (SIDE-381).
  const recRows = useMemo(() => {
    const keys = new Set(recs.map(pickKey));
    const extra = existing.filter((p) => !keys.has(pickKey(p))).map((p): Pick => ({ team: p.team, teamName: teamName(p.team), project: p.project ?? null, open: 0, done: 0, started: 0, repos: [] }));
    const shown = new Set([...recs, ...extra].map(pickKey));
    return groupByTeam([...recs, ...extra, ...created.filter((p) => !shown.has(pickKey(p)))]);
  }, [recs, existing, data, created]);
  const totals = useMemo(() => teamTotals(recs, selected), [recs, selected]);
  const q = filter.toLowerCase();
  // Team rows read "(rest of team)" once one of the team's projects is picked, "(whole team)" until then.
  const listTeams = new Set([...all, ...recRows].filter((p) => p.project && selected.has(pickKey(p))).map((p) => p.team));
  const entryTeams = new Set(entries.filter((e) => e.pick.project).map((e) => e.pick.team));
  const list = (browse ? all : recRows).filter((p) => !q || `${pickLabel(p, listTeams)} ${p.teamName}`.toLowerCase().includes(q));
  // A refresh can shorten the list under the cursor.
  useEffect(() => setCursor((c) => Math.max(0, Math.min(c, list.length - 1))), [list.length]);
  useEffect(() => {
    if (!jumpTo.current) return;
    const i = list.findIndex((p) => pickKey(p) === jumpTo.current);
    if (i >= 0) (setCursor(i), (jumpTo.current = undefined));
  }, [list]);

  // Arguments for the seed step, whose new rows aren't in state yet.
  const toEntries = (sel = selected, made: Pick[] = [], from = madeFrom) => {
    const byKey = new Map([...all, ...recRows, ...made].map((p) => [pickKey(p), p]));
    const order = [...recRows, ...made, ...all].map(pickKey).filter((k, i, a) => sel.has(k) && a.indexOf(k) === i);
    return order.map((k): Entry => {
      const pick = byKey.get(k)!;
      const prev = existing.find((p) => pickKey(p) === k);
      const suggested = prev ? { path: prev.repo, source: "your config" } : from.has(k) ? { path: from.get(k)!, source: "new project" } : suggestRepo(pick, repos);
      return { pick, repo: draft(suggested?.path ?? ""), session: draft(prev?.session ?? pick.project ?? pick.teamName), suggested };
    });
  };

  /** Records a project made (or found) in `team`: in the team's list, the suggestions and the picks. */
  const addCreated = (team: string, name: string, folder?: string) => {
    const pick: Pick = { team, teamName: teamName(team), project: name, open: 0, done: 0, started: 0, repos: [] };
    setData((d) => d && { ...d, teams: d.teams.map((t) => (t.key === team && !t.projects.includes(name) ? { ...t, projects: [...t.projects, name] } : t)) });
    setCreated((c) => [...c.filter((p) => pickKey(p) !== pickKey(pick)), pick]);
    setSelected((s) => new Set(s).add(pickKey(pick)));
    if (folder) setMadeFrom((m) => new Map(m).set(pickKey(pick), folder));
    return pick;
  };
  /** A team's project by name, ignoring case: making one that exists picks it instead. */
  const existingProject = (team: string, name: string) => data?.teams.find((t) => t.key === team)?.projects.find((p) => p.toLowerCase() === name.toLowerCase());

  const makeProject = (team: number, name: string) => {
    const t = teams[team]!;
    const found = existingProject(t.key, name);
    setNewProject(undefined);
    if (found) {
      jumpTo.current = pickKey(addCreated(t.key, found));
      return setError(`${found} already exists in ${t.name}: picked it`);
    }
    setBusy(`Creating ${name}…`);
    void createProject(t, name)
      .then((saved) => (jumpTo.current = pickKey(addCreated(t.key, saved))))
      .catch((e: Error) => setError(`Couldn't create ${name}: ${e.message}`))
      .finally(() => setBusy(undefined));
  };

  /** One project per picked folder, in order; then straight to the folder step with each folder set. */
  const makeFromDisk = async () => {
    const t = teams[seedTeam]!;
    const chosen = disk.filter((l) => diskPicked.has(l.path));
    const dupe = chosen.map(nameOf).find((n, i, a) => a.findIndex((m) => m.toLowerCase() === n.toLowerCase()) !== i);
    if (dupe) return (setSeedConfirm(false), setError(`Two folders would both be ${dupe}: r renames one`));
    const made: Pick[] = [];
    const from = new Map(madeFrom);
    for (const [i, l] of chosen.entries()) {
      const name = nameOf(l);
      setBusy(`Creating ${name} (${i + 1} of ${chosen.length})…`);
      try {
        const saved = existingProject(t.key, name) ?? (await createProject(t, name));
        const pick = addCreated(t.key, saved, tildify(l.path));
        made.push(pick);
        from.set(pickKey(pick), tildify(l.path));
      } catch (e) {
        setBusy(undefined);
        setSeedConfirm(false);
        // The ones made so far stay picked; skipping goes on with them.
        return setError(`Couldn't create ${name}: ${(e as Error).message}`);
      }
    }
    setBusy(undefined);
    setEntries(toEntries(new Set([...selected, ...made.map(pickKey)]), made, from));
    setCursor(0);
    setField("repo");
    setStep("repos");
  };

  const projects = () => entries.map((e) => toProject(e.pick, e.repo.text.trim(), e.session.text.trim(), existing.find((p) => pickKey(p) === pickKey(e.pick))));
  const setEntry = (i: number, patch: Partial<Entry>) => setEntries((es) => es.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const cloneable = (e: Entry | undefined) => (canClone && e && !e.repo.text.trim() ? e.pick.repos[0] : undefined);

  // Up to five open issues in the saved projects without a PR yet (one in review is already handled), started first.
  const loadFirstIssues = () => {
    const config = loadConfig();
    setBusy("Loading your issues…");
    fetchIssues()
      .then((all) => {
        const open = all
          .filter((i) => (i.state.type === "started" || i.state.type === "unstarted") && !i.prs)
          .flatMap((i) => {
            const p = projectFor(config, i.team, i.project);
            return p ? [{ ...i, session: p.session }] : [];
          });
        setFirstIssues([...open.filter((i) => i.state.type === "started"), ...open.filter((i) => i.state.type === "unstarted")].slice(0, FIRST_ISSUES));
      })
      .catch(() => setFirstIssues([]))
      .finally(() => setBusy(undefined));
  };

  /** Repos step → agent, once every row has a repo and a session. */
  const reposDone = () => {
    const bad = entries.findIndex((e) => !isFolder(e.repo.text));
    if (bad >= 0) return (setCursor(bad), setField("repo"), setError(`${pickLabel(entries[bad]!.pick, entryTeams)}: no folder at that path`));
    const blank = entries.findIndex((e) => !e.session.text.trim());
    if (blank >= 0) return (setCursor(blank), setField("session"), setError(`${pickLabel(entries[blank]!.pick, entryTeams)}: needs a session label`));
    // Folders of repos with no agent instructions get an offer next; a choice made before (esc back) is kept.
    const offers = entries
      .filter((e) => needsAgentsFile(e.repo.text))
      .map((e): AgentsOffer => {
        const folder = tildify(expandHome(e.repo.text.trim().replace(/(.)\/+$/, "$1")));
        return { folder, session: e.session.text.trim(), on: agentsOffers.find((o) => o.folder === folder)?.on ?? false };
      })
      .filter((o, i, all) => all.findIndex((x) => x.folder === o.folder) === i);
    setAgentsOffers(offers);
    setCursor(0);
    setStep(offers.length ? "agentsmd" : "agent");
  };

  /** Writes config.json after the last settings step, then the first agent (first run) or done. */
  const save = async (keys: boolean) => {
    saveConfig({ projects: projects(), agentCommand, linearStyle: linearStyle() });
    if (keys) {
      setBusy("Installing the Rex keys…");
      try {
        await installRexKeys();
        setWroteRex(true);
      } catch (e) {
        setError(`Rex keys: ${(e as Error).message}`);
      } finally {
        setBusy(undefined);
      }
    }
    const picked = agentsOffers.filter((o) => o.on);
    if (picked.length) {
      setBusy("Starting the AGENTS.md drafts…");
      const results = await Promise.allSettled(picked.map((o) => draftAgentsFile(o.folder, o.session, agentCommand)));
      setDrafting(picked.filter((_, i) => results[i]!.status === "fulfilled").map((o) => o.folder));
      const failed = results.flatMap((r, i) => (r.status === "rejected" ? [`${picked[i]!.folder}: ${(r.reason as Error).message}`] : []));
      if (failed.length) setError(`AGENTS.md draft: ${failed.join("; ")}`);
      setBusy(undefined);
    }
    setCursor(0);
    if (!firstRun) return setStep("done");
    setStep("first");
    loadFirstIssues();
  };

  useInput((input, k) => {
    if (k.ctrl && input === "c") return finish({ wrote: step === "first" || step === "done" });
    if (busy) return;
    setError(undefined);

    if (step === "welcome") {
      if (k.escape) return finish({ wrote: false });
      if (k.return && checks) return setStep(failing.length ? "checks" : "connect");
      return;
    }

    if (step === "checks") {
      if (k.escape) return finish({ wrote: false });
      if (k.downArrow || input === "j") return setCheckCursor((c) => Math.min(failing.length - 1, c + 1));
      if (k.upArrow || input === "k") return setCheckCursor((c) => Math.max(0, c - 1));
      if (claudeEdit) {
        if (k.escape) return setClaudeEdit(null);
        if (k.return) {
          const typed = claudeEdit.text.trim();
          if (!typed) return setError("Type the path to the Claude CLI, or esc to cancel");
          if (!resolveClaude(expandHome(typed))) return setError(`${typed} not found`);
          saveConfig({ claudePath: typed });
          setClaudeEdit(null);
          setClaudeSaved((n) => n + 1);
          // Claude (the first preset) is the agent to pick now that it's found, unless config.json has a custom command.
          if (!customAgent) setAgent(0);
          return;
        }
        const next = editDraft(claudeEdit, input, k);
        if (next) setClaudeEdit(next);
        return;
      }
      const at = failing[Math.min(checkCursor, failing.length - 1)];
      if (k.return && at?.fix) return (onFix(at.fix), finish({ wrote: false }));
      if (input === "p" && at?.name === "Claude Code") return setClaudeEdit(draft(configuredClaude() === "claude" ? "" : configuredClaude()));
      if (input === "s" && !blocked) return setSkipped(true);
      return;
    }

    if (step === "connect") {
      if (connected) return k.escape ? finish({ wrote: false }) : undefined;
      if (enteringKey) {
        if (k.escape) return (setEnteringKey(false), setKey(emptyDraft));
        if (k.return) {
          const typed = key.text.trim();
          if (!typed) return setError("Paste a key, or esc to choose browser sign-in");
          setBusy("Checking the key…");
          return void saveApiKey(typed)
            .then((name) => (setViewer(name), setConnected(true), setKey(emptyDraft), setEnteringKey(false)))
            .catch(() => setError("Linear didn't accept that key"))
            .finally(() => setBusy(undefined));
        }
        const next = editDraft(key, input, k);
        if (next) setKey(next);
        return;
      }
      if (k.escape) return finish({ wrote: false });
      if (k.downArrow || input === "j") return setMethod((m) => Math.min(METHODS.length - 1, m + 1));
      if (k.upArrow || input === "k") return setMethod((m) => Math.max(0, m - 1));
      if (k.return) {
        if (METHODS[method]!.id === "key") return setEnteringKey(true);
        if (METHODS[method]!.id === "signup") {
          void openUrl(SIGNUP_URL);
          setSignupOpened(true);
          return setMethod(METHODS.findIndex((m) => m.id === "browser"));
        }
        setBusy("Waiting for the browser sign-in…");
        setSigningIn(true);
        setLoginLog([]);
        return void login((line) => setLoginLog((l) => [...l, ...line.trim().split("\n")]))
          .then(() => setConnected(true))
          .catch((e: Error) => setError(e.message))
          .finally(() => (setBusy(undefined), setSigningIn(false)));
      }
      return;
    }

    if (step === "load") {
      if (k.escape) return finish({ wrote: false });
      if (error && input === "r") load();
      return;
    }

    if (step === "seed") {
      if (seedConfirm) {
        if (k.return || input === "y") return void makeFromDisk();
        if (k.escape || input === "n") return setSeedConfirm(false);
        return;
      }
      if (renaming) {
        const l = disk[cursor]!;
        if (k.escape) return setRenaming(undefined);
        if (k.return) {
          if (!renaming.text.trim()) return setError("Type a name");
          setDiskNames((m) => new Map(m).set(l.path, renaming.text.trim()));
          setDiskPicked((s) => new Set(s).add(l.path));
          return setRenaming(undefined);
        }
        const next = editDraft(renaming, input, k);
        if (next) setRenaming(next);
        return;
      }
      if (k.escape || input === "s") return (setCursor(0), setStep("pick"));
      if (input === "r" && disk[cursor]) return setRenaming(draft(nameOf(disk[cursor]!)));
      if (k.downArrow || input === "j") return setCursor((c) => Math.min(disk.length - 1, c + 1));
      if (k.upArrow || input === "k") return setCursor((c) => Math.max(0, c - 1));
      if (k.tab) return setSeedTeam((t) => (t + 1) % teams.length);
      if (input === " ") {
        const l = disk[cursor];
        if (!l) return;
        return setDiskPicked((s) => {
          const n = new Set(s);
          if (n.has(l.path)) n.delete(l.path);
          else n.add(l.path);
          return n;
        });
      }
      if (k.return) return diskPicked.size ? setSeedConfirm(true) : setError("Pick a folder (space), or s to skip");
      return;
    }

    if (step === "pick") {
      if (newProject) {
        const name = newProject.name.text.trim();
        if (newProject.confirm) {
          if (k.return || input === "y") return makeProject(newProject.team, name);
          if (k.escape || input === "n") return setNewProject({ ...newProject, confirm: false });
          return;
        }
        if (k.escape) return setNewProject(undefined);
        if (k.tab) return setNewProject({ ...newProject, team: (newProject.team + 1) % teams.length });
        if (k.return) return name ? setNewProject({ ...newProject, confirm: true }) : setError("Type a name for the project");
        const next = editDraft(newProject.name, input, k);
        if (next) setNewProject({ ...newProject, name: next });
        return;
      }
      if (filtering) {
        if (k.escape) return (setFilter(""), setFiltering(false), setCursor(0));
        if (k.return || k.downArrow) return setFiltering(false);
        if (k.backspace || k.delete) return (setFilter((f) => f.slice(0, -1)), setCursor(0));
        if (input && !k.ctrl && !k.meta) (setFilter((f) => f + input), setCursor(0));
        return;
      }
      if (k.downArrow || input === "j") return setCursor((c) => Math.min(list.length - 1, c + 1));
      if (k.upArrow || input === "k") return setCursor((c) => Math.max(0, c - 1));
      if (input === "/") return setFiltering(true);
      if (input === "r") return refresh();
      if (k.tab) return (setBrowse((b) => !b), setCursor(0));
      if (input === "n" && teams.length) {
        const at = teams.findIndex((t) => t.key === list[cursor]?.team);
        return setNewProject({ name: emptyDraft, team: Math.max(0, at), confirm: false });
      }
      if (input === " ") {
        const p = list[cursor];
        if (!p) return;
        return setSelected((s) => {
          const n = new Set(s);
          if (n.has(pickKey(p))) n.delete(pickKey(p));
          else n.add(pickKey(p));
          return n;
        });
      }
      if (k.escape) return filter ? (setFilter(""), setCursor(0)) : finish({ wrote: false });
      if (k.return) {
        if (!selected.size) return setError("Pick at least one team or project (space)");
        setEntries(toEntries());
        setCursor(0);
        setField("repo");
        setStep("repos");
      }
      return;
    }

    if (step === "repos") {
      if (k.escape) return (setCursor(0), setStep("pick"));
      if (k.downArrow) return setCursor((c) => Math.min(entries.length - 1, c + 1));
      if (k.upArrow) return setCursor((c) => Math.max(0, c - 1));
      if (k.return) return reposDone();
      const e = entries[cursor];
      if (!e) return;
      // In the repo field tab completes; it moves on to the session only once there's nothing half-typed.
      if (k.tab) {
        if (field === "repo" && !isRepo(e.repo.text)) {
          const done = completePath(e.repo.text);
          if (done !== e.repo.text) return setEntry(cursor, { repo: draft(done) });
          if (e.repo.text.trim() && !isFolder(e.repo.text)) return;
        }
        return setField((f) => (f === "repo" ? "session" : "repo"));
      }
      const gh = cloneable(e);
      if (field === "repo" && gh && input === "c") {
        setBusy(`Cloning ${gh} into ${cloneTarget(gh)}…`);
        return void cloneRepo(gh)
          .then((path) => setEntry(cursor, { repo: draft(path), suggested: { path, source: "cloned" } }))
          .catch((err: Error) => setError(err.message))
          .finally(() => setBusy(undefined));
      }
      const next = editDraft(e[field], input, k);
      if (next) setEntry(cursor, { [field]: next });
      return;
    }

    if (step === "agentsmd") {
      if (k.escape) return (setCursor(0), setStep("repos"));
      if (k.downArrow || input === "j") return setCursor((c) => Math.min(agentsOffers.length - 1, c + 1));
      if (k.upArrow || input === "k") return setCursor((c) => Math.max(0, c - 1));
      if (input === " ") return setAgentsOffers((os) => os.map((o, i) => (i === cursor ? { ...o, on: !o.on } : o)));
      if (k.return) return setStep("agent");
      return;
    }

    if (step === "agent") {
      if (k.escape) return agentsOffers.length ? setStep("agentsmd") : setStep("repos");
      if (k.downArrow || input === "j") return setAgent((a) => Math.min(agentChoices - 1, a + 1));
      if (k.upArrow || input === "k") return setAgent((a) => Math.max(0, a - 1));
      if (k.return) return setStep("style");
      return;
    }

    if (step === "style") {
      const onFile = STYLES[style]!.id === "file";
      if (k.escape) return setStep("agent");
      if (k.downArrow || (!onFile && input === "j")) return setStyle((x) => Math.min(STYLES.length - 1, x + 1));
      if (k.upArrow || (!onFile && input === "k")) return setStyle((x) => Math.max(0, x - 1));
      if (k.return) {
        if (onFile && !isFile(styleFile.text)) return setError(styleFile.text.trim() ? "No file at that path" : "Type the path to your guidelines file");
        return offerRex ? setStep("keys") : void save(false);
      }
      if (!onFile) return;
      if (k.tab) return setStyleFile(draft(completePath(styleFile.text, true)));
      const next = editDraft(styleFile, input, k);
      if (next) setStyleFile(next);
      return;
    }

    if (step === "keys") {
      if (k.escape) return setStep("style");
      if (k.return || input === "y") return void save(true);
      if (input === "s" || input === "n") return void save(false);
      return;
    }

    if (step === "first") {
      const list = firstIssues ?? [];
      if (k.escape) return finish({ wrote: true });
      if (input === "s") return finish({ wrote: true, open: {} });
      if (k.downArrow || input === "j") return setCursor((c) => Math.min(list.length - 1, c + 1));
      if (k.upArrow || input === "k") return setCursor((c) => Math.max(0, c - 1));
      if (k.return) return finish({ wrote: true, open: { launch: list[cursor]?.identifier } });
      return;
    }

    if (step === "done" && (k.return || k.escape || input === "q")) finish({ wrote: true });
  });

  // The AGENTS.md offer is part of the repos step: it only shows for some folders, so it isn't counted on its own.
  const current: Counted =
    step === "welcome" || step === "checks" || step === "load" ? "connect" : step === "done" ? counted.at(-1)! : step === "agentsmd" ? "repos" : step === "seed" ? "pick" : step;
  const at = counted.indexOf(current);
  const title = (
    <Box marginBottom={1}>
      <Text bold color={accent}>
        alto setup
      </Text>
      <Text>
        {"  "}
        <Text color={accent}>{"● ".repeat(at + 1)}</Text>
        <Text dimColor>{"○ ".repeat(counted.length - at - 1)}</Text>
        <Text dimColor> {at + 1} of {counted.length} · </Text>
        {STEPS[current][0]}
      </Text>
    </Box>
  );
  const status = (
    <>
      {busy && <Text color="yellow">{busy}</Text>}
      {error && <Text color="red">{error}</Text>}
    </>
  );

  if (step === "welcome") {
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        <Box marginBottom={1}>
          <Text bold color={accent}>
            alto
          </Text>
        </Box>
        <Text bold>Your Linear issues, each worked by a Claude Code agent</Text>
        <Text bold>in its own git worktree and Rex tab.</Text>
        <Box marginTop={1} marginBottom={1}>
          <Text dimColor>Setup takes about two minutes:</Text>
        </Box>
        {counted.map((id, i) => (
          <Text key={id}>
            {"  "}
            <Text color={accent}>{i + 1}</Text>
            {"  "}
            {STEPS[id][0].padEnd(Math.max(...counted.map((c) => STEPS[c][0].length)) + 2)}
            <Text dimColor>{STEPS[id][1]}</Text>
          </Text>
        ))}
        <Box marginTop={1}>
          {!checks ? (
            <Text dimColor>Checking prerequisites…</Text>
          ) : failing.length ? (
            <Text>
              <Text color={blocked ? "red" : "yellow"}>{blocked ? "✗" : "!"}</Text> {plural(failing.length, "thing")} to set up first: {failing.map((c) => c.name).join(", ")}
            </Text>
          ) : (
            <ChecksLine checks={checks} />
          )}
        </Box>
        <Hint>{checks ? "enter start · esc quit" : "esc quit"}</Hint>
      </Box>
    );
  }

  if (step === "checks") {
    const cursorAt = Math.min(checkCursor, failing.length - 1);
    const fix = failing[cursorAt]?.fix;
    const onClaude = failing[cursorAt]?.name === "Claude Code";
    const optional = failing.filter((c) => !c.required).map((c) => c.name);
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        {!checks ? (
          <Text dimColor>Checking prerequisites…</Text>
        ) : (
          <>
            <Text bold>{failing.length ? (blocked ? "A few things to set up first" : "Almost ready") : "All set"}</Text>
            <Text dimColor>{blocked ? "alto needs the ✗ ones. " : ""}Rechecking every {RECHECK_MS / 1000}s; this moves on by itself once they pass.</Text>
            <Box flexDirection="column" marginTop={1}>
              {checks.filter((c) => c.ok).map((c) => (
                <CheckRow key={c.name} c={c} width={width - 2} />
              ))}
              {failing.map((c, i) => (
                <Box key={c.name} marginTop={1} flexDirection="column">
                  <CheckRow c={c} on={i === cursorAt} width={width - 2} />
                  {c.name === "Claude Code" && (
                    <Box>
                      <Box width={17} flexShrink={0} />
                      {claudeEdit ? (
                        <Text>
                          <Text color={accent}>Path: </Text>
                          <Field d={claudeEdit} on placeholder="/path/to/claude" />
                        </Text>
                      ) : (
                        <Text color={i === cursorAt ? accent : muted}>Installed elsewhere or through a wrapper? p sets its path</Text>
                      )}
                    </Box>
                  )}
                </Box>
              ))}
            </Box>
          </>
        )}
        {status}
        <Hint>
          {claudeEdit
            ? "enter save · esc cancel · an alias won't work: use the file it runs (`type claude` shows it)"
            : [failing.length > 1 && "↑↓ choose", fix && "enter run fix", onClaude && "p set path", !blocked && optional.length && `s skip ${optional.join(", ")} for now`, "esc quit"].filter(Boolean).join(" · ")}
        </Hint>
      </Box>
    );
  }

  if (step === "connect" || step === "load")
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        {checks && <ChecksLine checks={checks} />}
        <Text>
          <Text color={connected ? "green" : "red"}>{connected ? "✓" : "✗"}</Text>{" "}
          {connected ? (
            <>
              {viewer ? <>Connected as <Text bold>{viewer}</Text></> : "Linear connected"}
              <Text dimColor> · {process.env.LINEAR_API_KEY ? "API key" : "browser sign-in"}</Text>
            </>
          ) : (
            <>
              Linear <Text dimColor>not connected</Text>
            </>
          )}
        </Text>
        {!connected && !enteringKey && !signingIn && (
          <Box flexDirection="column" marginTop={1}>
            {signupOpened && (
              <Box flexDirection="column" marginBottom={1}>
                <Text>
                  <Text color={accent}>Linear's sign-up is open in your browser.</Text> It's free. Come back when your workspace is ready, then choose Browser sign-in.
                </Text>
                <Text dimColor>Not open? {SIGNUP_URL}</Text>
              </Box>
            )}
            <Text bold>How should alto connect to Linear?</Text>
            <Box flexDirection="column" marginTop={1}>
              {METHODS.map((m, i) => {
                const on = i === method;
                return (
                  <Box key={m.id} flexDirection="column">
                    <Box backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                      <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                      <Text bold={on} color={on ? accent : undefined}>
                        {m.label}
                      </Text>
                    </Box>
                    <Box paddingLeft={4}>
                      <Text dimColor>{m.note}</Text>
                    </Box>
                  </Box>
                );
              })}
            </Box>
            <Box marginTop={1}>
              <Text dimColor>Want personal projects kept apart from work? Sign in to a personal workspace.</Text>
            </Box>
          </Box>
        )}
        {!connected && enteringKey && (
          <Box flexDirection="column" marginTop={1}>
            <Text>Paste a personal API key (Linear → Settings → Security & access → Personal API keys).</Text>
            <Box borderStyle="round" borderColor={accent} paddingX={1}>
              <Field d={{ ...key, text: key.text.replace(/./g, "•") }} on placeholder="lin_api_…" />
            </Box>
          </Box>
        )}
        {!connected && signingIn && (
          <Box flexDirection="column" marginTop={1}>
            {loginLog.map((l, i) => (
              <Text key={i} dimColor>
                {l}
              </Text>
            ))}
          </Box>
        )}
        {step === "load" && !error && <Text dimColor>Reading your assigned issues and looking for their repos…</Text>}
        {status}
        <Hint>
          {step === "load"
            ? error ? "r retry · esc quit" : "esc quit"
            : signingIn ? "ctrl+c quit" : enteringKey ? "enter connect · esc back" : "↑↓ choose · enter select · esc quit"}
        </Hint>
      </Box>
    );

  if (step === "seed") {
    const height = Math.max(4, rows - 12);
    const start = scrollOffset(cursor, disk.length, height);
    const nameW = Math.min(34, Math.max(16, ...disk.map((l) => nameOf(l).length + 2), (renaming?.text.length ?? 0) + 3));
    const pathW = Math.min(44, Math.max(20, ...disk.map((l) => tildify(l.path).length + 2)));
    const team = teams[seedTeam];
    const anyProjects = !!data?.teams.some((t) => t.projects.length);
    const names = disk.filter((l) => diskPicked.has(l.path)).map(nameOf);
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>{anyProjects ? "Nothing assigned to you yet." : "No Linear projects yet."} Make some from what you work on?</Text>
        <Text dimColor>Each folder you pick becomes a Linear project, with the folder already set. Most recently worked in first.</Text>
        <Box flexDirection="column" marginTop={1}>
          {disk.slice(start, start + height).map((l, i) => {
            const on = start + i === cursor;
            const picked = diskPicked.has(l.path);
            return (
              <Box key={l.path} backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                <Text color={picked ? accent : muted}>{picked ? "[x] " : "[ ] "}</Text>
                <Box width={nameW}>
                  {on && renaming ? <Field d={renaming} on /> : <Text bold={on}>{truncate(nameOf(l), nameW - 1)}</Text>}
                </Box>
                <Box width={pathW}>
                  <Text dimColor>{truncate(tildify(l.path), pathW - 1)}</Text>
                </Box>
                <Text dimColor>
                  {l.folder ? "Claude session" : "commit"} {ago(l.used!)}
                </Text>
              </Box>
            );
          })}
        </Box>
        <Box marginTop={1}>
          {seedConfirm ? (
            <Text>
              Create {names.length === 1 ? <Text bold>{names[0]}</Text> : <><Text bold>{plural(names.length, "project")}</Text> ({names.join(", ")})</>} in {workspace} / {team?.name}?
            </Text>
          ) : (
            <Text>
              <Text dimColor>In </Text>
              {workspace} / {team?.name}
              {teams.length > 1 && <Text dimColor> (tab to change)</Text>}
            </Text>
          )}
        </Box>
        {status}
        <Hint>
          {seedConfirm
            ? "enter create · esc back"
            : renaming
              ? "type a name · enter done · esc cancel"
              : `${diskPicked.size} picked · space toggle · r rename${teams.length > 1 ? " · tab team" : ""} · enter create · s skip to all teams and projects`}
        </Hint>
      </Box>
    );
  }

  if (step === "pick") {
    const height = Math.max(5, rows - (newProject ? 13 : 9));
    const start = scrollOffset(cursor, list.length, height);
    const labelW = Math.min(44, Math.max(20, ...list.map((p) => pickLabel(p, listTeams).length + 2)));
    // A team row counts what it would take: its team's issues outside picked projects.
    const counts = (p: Pick) => {
      const n = p.project ? p : (totals.get(p.team) ?? p);
      return n.open || n.done ? `${String(n.open).padStart(2)} open${n.done ? ` · ${String(n.done).padStart(2)} done in 30d` : ""}` : "";
    };
    // The cycles tag lines up after the longest count.
    const countW = Math.max(0, ...list.map((p) => counts(p).length)) + 2;
    const open = data?.issues.filter((i) => i.open) ?? [];
    const teamCount = new Set(open.map((i) => i.team)).size;
    const active = recs.filter(isActive).length;
    const found = existing.length
      ? "Your configured projects are picked."
      : `Found ${plural(open.length, "open issue")} assigned to you in ${plural(teamCount, "team")}.` +
        (active ? ` The ${active} with work in the last 30 days ${active === 1 ? "is" : "are"} picked.` : "");
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text>
          <Text bold>{browse ? "All teams and projects" : "Which teams and projects are you working on?"}</Text>
          <Text dimColor>  in {workspace}</Text>
        </Text>
        <Text dimColor>{recRows.length === 0 ? EMPTY : browse ? "Includes ones with nothing assigned to you yet. n makes a project." : found}</Text>
        {recRows.length > 0 && <Text dimColor>Pick a team to see all its issues in one session, or pick its projects to give each its own session.</Text>}
        <Box flexDirection="column" marginTop={1}>
          {list.length === 0 && <Text dimColor>  {filter ? "Nothing matches" : "Nothing here yet: tab to browse all, or n to make a project"}</Text>}
          {list.slice(start, start + height).map((p, i) => {
            const on = start + i === cursor;
            const picked = selected.has(pickKey(p));
            return (
              <Box key={pickKey(p)} backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                <Text color={picked ? accent : muted}>{picked ? "[x] " : "[ ] "}</Text>
                <Box width={labelW}>
                  <Text bold={on}>{truncate(pickLabel(p, listTeams), labelW - 1)}</Text>
                </Box>
                <Text dimColor>{counts(p).padEnd(countW)}</Text>
                {cycleTeams.has(p.team) && <Text color={muted}>cycles</Text>}
              </Box>
            );
          })}
        </Box>
        {newProject && (
          <Box flexDirection="column" marginTop={1} borderStyle="round" borderColor={accent} paddingX={1} width={width - 2}>
            {newProject.confirm ? (
              <Text>
                Create <Text bold>{newProject.name.text.trim()}</Text> in {workspace} / {teams[newProject.team]?.name}?
              </Text>
            ) : (
              <>
                <Text>
                  <Text bold>New project </Text>
                  <Field d={newProject.name} on placeholder="name" />
                </Text>
                <Text>
                  <Text dimColor>in {workspace} / </Text>
                  {teams[newProject.team]?.name}
                  {teams.length > 1 && <Text dimColor> (tab to change)</Text>}
                </Text>
              </>
            )}
          </Box>
        )}
        {status}
        <Box marginTop={1}>
          {filtering || filter ? <Text color={filtering ? accent : undefined}>/{filter}{filtering ? "▏" : ""}  </Text> : null}
          <Text dimColor>
          {newProject
            ? newProject.confirm
              ? "enter create · esc edit"
              : `type a name${teams.length > 1 ? " · tab team" : ""} · enter next · esc cancel`
            : filtering
              ? "type to search · enter done · esc clear"
              : `${selected.size} picked · space toggle · tab ${browse ? "suggested" : "browse all"} · / search · n new project · r refresh · enter next · esc quit`}
          </Text>
        </Box>
      </Box>
    );
  }

  if (step === "repos") {
    let labelW = Math.min(36, Math.max(16, ...entries.map((e) => pickLabel(e.pick, entryTeams).length + 2)));
    let repoW = Math.min(46, Math.max(24, ...entries.map((e) => e.repo.text.length + 4)));
    // Fits the longest note ("PRs from 4 repos", common on team rows), so it never runs into the session.
    let srcW = Math.max(14, ...entries.map((e) => (e.suggested?.source.length ?? 0) + 1)) + 2;
    const sessionW = Math.min(24, Math.max(12, ...entries.map((e) => e.session.text.length + 1)));
    // Too narrow for all four: drop where the folder was found, then share what's left between name and folder.
    const room = width - 4 - sessionW;
    if (labelW + repoW + srcW > room) {
      srcW = 0;
      labelW = Math.min(labelW, Math.max(16, Math.floor(room * 0.42)));
      repoW = Math.min(repoW, room - labelW);
    }
    const height = Math.max(4, Math.floor((rows - 12) / 2));
    const start = scrollOffset(Math.min(cursor, entries.length - 1), entries.length, height);
    const e = entries[cursor];
    const gh = cloneable(e);
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text>
          <Text bold>Where's the code?</Text>
          <Text dimColor>  A git repo (a worktree per issue), a folder of repos, or any folder (agents work in it directly). Agents run in tabs of the Rex session.</Text>
        </Text>
        <Box marginTop={1}>
          <Text dimColor>{"  " + "".padEnd(labelW) + "Folder".padEnd(repoW + srcW) + "Rex session"}</Text>
        </Box>
        {entries.slice(start, start + height).map((x, i) => {
          const on = start + i === cursor;
          const kind = pathKind(x.repo.text);
          const found = !!kind;
          const source = x.suggested && x.repo.text === x.suggested.path ? x.suggested.source : "";
          const help = !kind
            ? `type a path (tab completes)${x.pick.repos[0] && canClone && !x.repo.text.trim() ? ` · c clone ${x.pick.repos[0]}` : ""}`
            : on
              ? `✓ ${kindNote(x.repo.text)}`
              : "";
          return (
            <Box key={pickKey(x.pick)} flexDirection="column">
              <Box backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                <Box width={labelW}>
                  <Text bold={on}>{truncate(pickLabel(x.pick, entryTeams), labelW - 1)}</Text>
                </Box>
                <Box width={repoW}>
                  <Text color={found ? "green" : "red"}>{found ? "✓ " : "✗ "}</Text>
                  <Field d={x.repo} on={on && field === "repo"} placeholder="not found" width={repoW - 3} />
                </Box>
                {srcW > 0 && (
                  <Box width={srcW}>
                    <Text dimColor>{source}</Text>
                  </Box>
                )}
                <Field d={x.session} on={on && field === "session"} width={sessionW} />
              </Box>
              {help && (
                <Box paddingLeft={labelW + 4}>
                  <Text dimColor>{help}</Text>
                </Box>
              )}
            </Box>
          );
        })}
        {status}
        <Hint>{`type to edit · tab ${field === "repo" ? "complete/session" : "folder"}${gh && field === "repo" ? " · c clone" : ""} · ↑↓ move · enter next · esc back`}</Hint>
      </Box>
    );
  }

  if (step === "agentsmd") {
    const n = agentsOffers.length;
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>{n === 1 ? "This folder of repos has" : "These folders of repos have"} no AGENTS.md or CLAUDE.md.</Text>
        <Text dimColor>
          Agents start there not knowing which repo does what. {n === 1 ? "Check it" : "Check one"} and an agent drafts AGENTS.md from each README, plus a CLAUDE.md that
          imports it, in a background tab for you to review.
        </Text>
        <Box flexDirection="column" marginTop={1}>
          {agentsOffers.map((o, i) => {
            const on = i === cursor;
            return (
              <Box key={o.folder} backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                <Text color={o.on ? accent : muted}>{o.on ? "[x] " : "[ ] "}</Text>
                <Text bold={on}>{truncate(o.folder, Math.max(20, width - 34 - o.session.length))}</Text>
                <Text dimColor>{o.on ? `  drafts in a tab of ${o.session}` : ""}</Text>
              </Box>
            );
          })}
        </Box>
        <Box marginTop={1}>
          <Text dimColor>A folder of repos usually isn't a git repo itself, so these files aren't versioned or shared.</Text>
        </Box>
        {status}
        <Hint>space toggle · ↑↓ move · enter next · esc back</Hint>
      </Box>
    );
  }

  const saveNote = `Saves to ${tildify(CONFIG_PATH)}${existing.length ? "; other settings stay" : ""}`;

  if (step === "agent") {
    const options = [
      ...agents.map((a) => ({ label: a.label, note: a.path ? tildify(a.path) : `${a.bin} isn't on your PATH`, installed: !!a.path, experimental: a.experimental })),
      ...(customAgent ? [{ label: "Custom (from config.json)", note: customAgent, installed: true, experimental: true }] : []),
    ];
    const picked = agents[agent];
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>Which agent should work on your issues?</Text>
        <Text dimColor>
          alto opens it in a new tab with the issue as its prompt.
        </Text>
        <Box flexDirection="column" marginTop={1}>
          {options.map((r, i) => {
            const on = i === agent;
            return (
              <Box key={r.label} width={width - 2}>
                <Text color={on ? accent : r.installed ? undefined : muted}>{on ? "(•) " : "( ) "}</Text>
                <Box width={28}>
                  <Text bold={on} color={on ? accent : r.installed ? undefined : muted}>
                    {r.label}
                  </Text>
                  {r.experimental && <Text color={muted}> experimental</Text>}
                </Box>
                <Box width={15}>
                  <Text color={r.installed ? "green" : muted}>{r.installed ? "installed" : "not installed"}</Text>
                </Box>
                <Text dimColor>{r.installed ? truncate(r.note, width - 50) : ""}</Text>
              </Box>
            );
          })}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>Runs: {agentCommand}</Text>
          {picked && !picked.path && <Text color="yellow">{picked.bin} isn't installed yet</Text>}
          {picked?.bin !== "claude" && <Text dimColor>{EXPERIMENTAL_AGENT_NOTE}</Text>}
        </Box>
        {status}
        <Hint>↑↓ choose · enter next · esc back · change it later in Settings</Hint>
      </Box>
    );
  }

  if (step === "style") {
    const id = STYLES[style]!.id;
    const text = id === "alto" ? promptTemplate("workflow-style") : id === "file" ? readText(styleFile.text) : "";
    const lines = text.split("\n");
    const intro = "Always on: agents work on the issue's branch and put its ID in commits and the PR title, which links the PR.";
    const noteW = width - 32;
    // Lines left for the preview, less what the intro and notes wrap to, and the save note when it shows.
    const room = Math.max(4, rows - (offerRex ? 14 : 16) - wrappedLines(intro, width - 2) - STYLES.reduce((n, r) => n + wrappedLines(r.note, noteW) - 1, 0));
    let height = 0;
    for (let used = 0; height < lines.length; height++) {
      const l = lines[height]!;
      used += wrappedLines(l.replace(/^- /, ""), width - 6 - (l.startsWith("- ") ? 2 : 0));
      if (used > room) break;
    }
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>How should agents work and file Linear issues?</Text>
        <Text dimColor>{intro}</Text>
        <Box flexDirection="column" marginTop={1}>
          {STYLES.map((r, i) => {
            const on = i === style;
            return (
              <Box key={r.id} width={width - 2}>
                <Box width={4} flexShrink={0}>
                  <Text color={on ? accent : undefined}>{on ? "(•) " : "( ) "}</Text>
                </Box>
                <Box width={26} flexShrink={0}>
                  <Text bold={on} color={on ? accent : undefined}>
                    {r.label}
                  </Text>
                </Box>
                {r.id === "file" && on ? (
                  <>
                    <Text color={isFile(styleFile.text) ? "green" : "red"}>{isFile(styleFile.text) ? "✓ " : "✗ "}</Text>
                    <Field d={styleFile} on placeholder="~/path/to/linear.md" />
                  </>
                ) : (
                  // Wraps under itself, not under the label.
                  <Box width={noteW}>
                    <Text dimColor>{r.note}</Text>
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
        {text && (
          <Box flexDirection="column" marginTop={1} borderStyle="round" borderColor={muted} paddingX={1} width={width - 2}>
            {lines.slice(0, height).map((l, i) =>
              l.startsWith("#") ? (
                <Text key={i} bold>
                  {l.replace(/^#+\s*/, "")}
                </Text>
              ) : (
                // Bullets wrap under their text, not under the dash.
                <Box key={i}>
                  <Box width={l.startsWith("- ") ? 2 : 0} flexShrink={0}>
                    <Text dimColor>{l.startsWith("- ") ? "-" : ""}</Text>
                  </Box>
                  <Text dimColor>{l.replace(/^- /, "") || " "}</Text>
                </Box>
              ),
            )}
            {lines.length > height && <Text dimColor>… {plural(lines.length - height, "more line")}</Text>}
          </Box>
        )}
        {!offerRex && (
          <Box marginTop={1}>
            <Text dimColor>{saveNote}</Text>
          </Box>
        )}
        {status}
        <Hint>{`↑↓ choose${id === "file" ? " · type a path (tab completes)" : ""} · enter ${offerRex ? "next" : "save"} · esc back`}</Hint>
      </Box>
    );
  }

  if (step === "keys")
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>Install the Rex shortcuts?</Text>
        <Text dimColor>They work from any Rex tab, so you can hop between agents and alto.</Text>
        <Box flexDirection="column" marginTop={1}>
          <Text>
            {"  "}
            <Text color={accent}>{"ctrl+0".padEnd(18)}</Text>back to alto
          </Text>
          <Text>
            {"  "}
            <Text color={accent}>{rexKey("cmd+t").padEnd(18)}</Text>new tab in the current project's repo
          </Text>
        </Box>
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>Links rex/alto.lua into ~/.config/rex and adds require("alto") to init.lua.</Text>
          <Text dimColor>{saveNote}</Text>
        </Box>
        {status}
        <Hint>enter install and save · s skip · esc back</Hint>
      </Box>
    );

  const saved = (
    <Text>
      <Text color="green">✓</Text> Saved {plural(entries.length, "project")}
      {wroteRex && (
        <>
          {"   "}
          <Text color="green">✓</Text> Rex keys installed
        </>
      )}
      {drafting.length > 0 && (
        <>
          {"   "}
          <Text color="green">✓</Text> Drafting AGENTS.md in {drafting.join(", ")}
        </>
      )}
    </Text>
  );
  // Picked teams that use cycles: one line pointing at the Issues tab's Cycle scope.
  const pickedCycleTeams = [...new Set(entries.map((e) => e.pick.team))].filter((k) => cycleTeams.has(k)).map(teamName);
  const cycleHint = pickedCycleTeams.length ? <Text dimColor>· v in Issues shows {teamsPossessive(pickedCycleTeams)} whole cycle</Text> : null;
  const reminders = (checks ?? []).filter((c) => !c.ok).map((c) => (
    <Text key={c.name} dimColor>
      · {c.name}: {c.fix ? `\`${c.fix}\`` : c.detail}
      {c.off ? ` turns on ${c.off}` : ""} (`alto doctor` rechecks)
    </Text>
  ));

  if (step === "first") {
    const list = firstIssues ?? [];
    // Grouped by status name, in list order (started ones first).
    const groups = [...new Set(list.map((i) => i.state.name))].map((name) => {
      const items = list.filter((i) => i.state.name === name);
      return [items[0]!.state.type === "started" ? "◐" : "○", name, items] as const;
    });
    const idW = Math.max(8, ...list.map((i) => i.identifier.length + 2));
    const titleW = Math.min(56, Math.max(24, ...list.map((i) => i.title.length + 2)), width - idW - 24);
    let n = -1;
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        {saved}
        {reminders}
        <Box marginTop={1} flexDirection="column">
          <Text bold>Pick an issue to hand to {agents[agent]?.label ?? "your agent"}.</Text>
          <Text dimColor>alto makes a worktree, opens a Rex tab and starts the agent.{!offerRex || wroteRex ? " ctrl+0 brings you back." : ""}</Text>
          {cycleHint}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          {firstIssues && !list.length && <Text dimColor>No open issues in these projects yet. s opens alto, where n files one.</Text>}
          {groups.map(([mark, name, items]) =>
            items.length ? (
              <Box key={name} flexDirection="column">
                <Text dimColor>
                  {"  "}
                  <Text color={mark === "◐" ? "yellow" : undefined}>{mark}</Text> {name}
                </Text>
                {items.map((i) => {
                  const on = ++n === cursor;
                  return (
                    <Box key={i.identifier} backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                      <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                      <Box width={idW}>
                        <Text dimColor>{i.identifier}</Text>
                      </Box>
                      <Box width={titleW}>
                        <Text bold={on}>{truncate(i.title, titleW - 1)}</Text>
                      </Box>
                      <Text dimColor>{i.session}</Text>
                    </Box>
                  );
                })}
              </Box>
            ) : null,
          )}
        </Box>
        {status}
        <Hint>{list.length ? "↑↓ choose · enter launch · s skip to alto · esc quit" : "s open alto · esc quit"}</Hint>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" paddingX={1} width={width}>
      {title}
      <Text>
        <Text color="green">✓</Text> Saved {plural(entries.length, "project")} to {tildify(CONFIG_PATH)}
      </Text>
      {wroteRex && (
        <Text>
          <Text color="green">✓</Text> Rex keys installed
        </Text>
      )}
      {drafting.map((f) => (
        <Text key={f}>
          <Text color="green">✓</Text> Drafting AGENTS.md in {f}: review it in its AGENTS.md tab
        </Text>
      ))}
      <Box flexDirection="column" marginTop={1}>
        {reminders}
        {cycleHint}
        <Text dimColor>· Run `alto init` any time to add or remove projects</Text>
      </Box>
      <Hint>enter done</Hint>
    </Box>
  );
}
