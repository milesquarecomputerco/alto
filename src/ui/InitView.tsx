// `alto init`: connect Linear, pick teams/projects, confirm repos, pick the agent, write config, offer the Rex keys.
import { existsSync } from "node:fs";
import { useEffect, useMemo, useState } from "react";
import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { type Check, runChecks } from "../checks.ts";
import { AGENTS, CONFIG_PATH, configuredAgentCommand, expandHome, type ProjectConfig, saveConfig } from "../config.ts";
import {
  browseAll, detectAgents, fetchSetupData, findRepos, installRexKeys, linearConnected, type LocalRepo, type Pick, pickKey, pickLabel, recommend,
  isActive, preselectAgent, rexKeysInstalled, saveApiKey, type SetupData, suggestRepo, tildify, toProject,
} from "../init.ts";
import { login } from "../linear-mcp.ts";
import { type Draft, editDraft, emptyDraft } from "./CaptureModal.tsx";
import { accent, scrollOffset, selectedBg, truncate } from "./theme.tsx";

type Step = "connect" | "load" | "pick" | "repos" | "agent" | "review" | "rex" | "done";
type Entry = { pick: Pick; repo: Draft; session: Draft };

/** The two ways to connect Linear, shown as an explicit choice (SIDE-255). API key first: it's the full-featured path. */
const METHODS = [
  { id: "key", label: "API key (recommended)", note: "Full features. Paste a personal key from Linear → Settings → Security & access." },
  { id: "browser", label: "Browser sign-in", note: "For workspaces that block API keys. Goes through Linear's MCP: about 2x slower, no manual sort order or status colors." },
] as const;

const draft = (text = ""): Draft => ({ text, caret: text.length });
const tildePath = (p: string) => expandHome(p.trim());

function Field({ d, on, placeholder }: { d: Draft; on: boolean; placeholder?: string }) {
  if (!on) return d.text ? <Text>{d.text}</Text> : <Text dimColor>{placeholder}</Text>;
  return (
    <Text>
      {d.text.slice(0, d.caret)}
      <Text inverse>{d.text[d.caret] ?? " "}</Text>
      {d.text.slice(d.caret + 1)}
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

/** `existing`: the projects already in config.json; rerunning starts from them and keeps their other settings. */
export function InitView({ existing, onDone }: { existing: ProjectConfig[]; onDone: (wrote: boolean) => void }) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const width = Math.max(60, columns - 2);
  const [step, setStep] = useState<Step>("connect");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();

  // connect
  const [checks, setChecks] = useState<Check[]>();
  const [connected, setConnected] = useState(linearConnected());
  const [key, setKey] = useState<Draft>(emptyDraft);
  const [method, setMethod] = useState(0);
  const [enteringKey, setEnteringKey] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [loginLog, setLoginLog] = useState<string[]>([]);
  useEffect(() => void runChecks().then(setChecks), []);

  // pick
  const [data, setData] = useState<SetupData>();
  const [repos, setRepos] = useState<LocalRepo[]>([]);
  const [browse, setBrowse] = useState(false);
  const [filter, setFilter] = useState("");
  const [filtering, setFiltering] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // repos
  const [entries, setEntries] = useState<Entry[]>([]);
  const [field, setField] = useState<"repo" | "session">("repo");
  const [wroteRex, setWroteRex] = useState<boolean>();

  // agent: presets marked installed or not; a custom command already in config.json gets its own row at the end
  const agents = useMemo(detectAgents, []);
  const customAgent = useMemo(() => {
    const cmd = configuredAgentCommand();
    return cmd && !AGENTS.some((a) => a.command === cmd) ? cmd : undefined;
  }, []);
  const [agent, setAgent] = useState(() => {
    const i = preselectAgent(agents, configuredAgentCommand());
    return i < 0 ? agents.length : i;
  });
  const agentRows = agents.length + (customAgent ? 1 : 0);
  /** What config.json gets: the preset's command, or the custom one kept as written. */
  const agentCommand = agents[agent]?.command ?? customAgent ?? AGENTS[0].command;

  const finish = (wrote: boolean) => {
    onDone(wrote);
    exit();
  };

  const load = () => {
    setStep("load");
    setError(undefined);
    Promise.all([fetchSetupData(), Promise.resolve().then(() => findRepos())])
      .then(([d, r]) => {
        const recs = recommend(d);
        setData(d);
        setRepos(r);
        setSelected(new Set(existing.length ? existing.map(pickKey) : recs.filter(isActive).map(pickKey)));
        setBrowse(recs.length === 0 && existing.length === 0);
        setStep("pick");
      })
      .catch((e: Error) => setError(e.message));
  };

  const recs = useMemo(() => (data ? recommend(data) : []), [data]);
  const all = useMemo(() => (data ? browseAll(data, recs) : []), [data, recs]);
  const teamName = (team: string) => data?.teams.find((t) => t.key === team)?.name ?? team;
  // Configured projects stay on the recommended list even when they have no recent issues.
  const recRows = useMemo(() => {
    const keys = new Set(recs.map(pickKey));
    const extra = existing.filter((p) => !keys.has(pickKey(p))).map((p): Pick => ({ team: p.team, teamName: teamName(p.team), project: p.project ?? null, open: 0, done: 0, started: 0, repos: [] }));
    return [...recs, ...extra];
  }, [recs, existing, data]);
  const q = filter.toLowerCase();
  const list = (browse ? all : recRows).filter((p) => !q || `${pickLabel(p)} ${p.teamName}`.toLowerCase().includes(q));

  const toEntries = () => {
    const byKey = new Map([...all, ...recRows].map((p) => [pickKey(p), p]));
    const order = [...recRows, ...all].map(pickKey).filter((k, i, a) => selected.has(k) && a.indexOf(k) === i);
    return order.map((k): Entry => {
      const pick = byKey.get(k)!;
      const prev = existing.find((p) => pickKey(p) === k);
      return { pick, repo: draft(prev?.repo ?? suggestRepo(pick, repos) ?? ""), session: draft(prev?.session ?? pick.project ?? pick.teamName) };
    });
  };

  const projects = () => entries.map((e) => toProject(e.pick, e.repo.text.trim(), e.session.text.trim(), existing.find((p) => pickKey(p) === pickKey(e.pick))));
  // Claude Code is the default, so saveConfig drops it from the file; the review shows what's written.
  const written = () => ({ ...(agentCommand !== AGENTS[0].command && { agentCommand }), projects: projects() });

  useInput((input, k) => {
    if (k.ctrl && input === "c") return finish(false);
    if (busy) return;
    setError(undefined);

    if (step === "connect") {
      if (connected) return k.escape ? finish(false) : k.return ? load() : undefined;
      if (enteringKey) {
        if (k.escape) return (setEnteringKey(false), setKey(emptyDraft));
        if (k.return) {
          const typed = key.text.trim();
          if (!typed) return setError("Paste a key, or esc to choose browser sign-in");
          setBusy("Checking the key…");
          return void saveApiKey(typed)
            .then(() => (setConnected(true), setKey(emptyDraft), setEnteringKey(false)))
            .catch(() => setError("Linear didn't accept that key"))
            .finally(() => setBusy(undefined));
        }
        const next = editDraft(key, input, k);
        if (next) setKey(next);
        return;
      }
      if (k.escape) return finish(false);
      if (k.downArrow || input === "j") return setMethod((m) => Math.min(METHODS.length - 1, m + 1));
      if (k.upArrow || input === "k") return setMethod((m) => Math.max(0, m - 1));
      if (k.return) {
        if (METHODS[method]!.id === "key") return setEnteringKey(true);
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
      if (k.escape) return finish(false);
      if (error && input === "r") load();
      return;
    }

    if (step === "pick") {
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
      if (k.tab) return (setBrowse((b) => !b), setCursor(0));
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
      if (k.escape) return filter ? (setFilter(""), setCursor(0)) : finish(false);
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
      if (k.tab) return setField((f) => (f === "repo" ? "session" : "repo"));
      if (k.return) {
        const bad = entries.findIndex((e) => !e.repo.text.trim() || !existsSync(tildePath(e.repo.text)));
        if (bad >= 0) return (setCursor(bad), setField("repo"), setError(`${pickLabel(entries[bad]!.pick)}: no repo at that path`));
        const blank = entries.findIndex((e) => !e.session.text.trim());
        if (blank >= 0) return (setCursor(blank), setField("session"), setError(`${pickLabel(entries[blank]!.pick)}: needs a session label`));
        return setStep("agent");
      }
      const e = entries[cursor];
      const next = e && editDraft(e[field], input, k);
      if (next) setEntries((es) => es.map((x, i) => (i === cursor ? { ...x, [field]: next } : x)));
      return;
    }

    if (step === "agent") {
      if (k.escape) return setStep("repos");
      if (k.downArrow || input === "j") return setAgent((a) => Math.min(agentRows - 1, a + 1));
      if (k.upArrow || input === "k") return setAgent((a) => Math.max(0, a - 1));
      if (k.return) return setStep("review");
      return;
    }

    if (step === "review") {
      if (k.escape) return setStep("agent");
      if (k.return) {
        saveConfig({ projects: projects(), agentCommand });
        return setStep(rexKeysInstalled() ? "done" : "rex");
      }
      return;
    }

    if (step === "rex") {
      if (input === "y") {
        setBusy("Installing…");
        return void installRexKeys()
          .then(() => (setWroteRex(true), setStep("done")))
          .catch((e: Error) => setError(e.message))
          .finally(() => setBusy(undefined));
      }
      if (input === "n" || k.escape || k.return) return (setWroteRex(false), setStep("done"));
      return;
    }

    if (step === "done" && (k.return || k.escape || input === "q")) finish(true);
  });

  const title = (
    <Box marginBottom={1}>
      <Text bold color={accent}>
        alto setup
      </Text>
      <Text dimColor>  {["connect", "pick", "repos", "agent", "review"].map((s) => (s === step || (s === "connect" && step === "load") ? `[${s}]` : s)).join(" · ")}</Text>
    </Box>
  );
  const status = (
    <>
      {busy && <Text color="yellow">{busy}</Text>}
      {error && <Text color="red">{error}</Text>}
    </>
  );

  if (step === "connect" || step === "load")
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        {!checks ? (
          <Text dimColor>Checking prerequisites…</Text>
        ) : (
          checks.map((c) => (
            <Text key={c.name}>
              <Text color={c.ok ? "green" : c.required ? "red" : "yellow"}>{c.ok ? "✓" : c.required ? "✗" : "!"}</Text> {c.name.padEnd(12)}
              <Text dimColor>{c.detail}</Text>
            </Text>
          ))
        )}
        <Text>
          <Text color={connected ? "green" : "red"}>{connected ? "✓" : "✗"}</Text> {"Linear".padEnd(12)}
          <Text dimColor>{connected ? (process.env.LINEAR_API_KEY ? "API key" : "signed in (MCP)") : "not connected"}</Text>
        </Text>
        {!connected && !enteringKey && !signingIn && (
          <Box flexDirection="column" marginTop={1}>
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
        {step === "load" && !error && <Text color="yellow">Loading your teams and issues…</Text>}
        {status}
        <Hint>
          {step === "load"
            ? error ? "r retry · esc quit" : "esc quit"
            : connected ? "enter next · esc quit" : signingIn ? "ctrl+c quit" : enteringKey ? "enter connect · esc back" : "↑↓ choose · enter select · esc quit"}
        </Hint>
      </Box>
    );

  if (step === "pick") {
    const height = Math.max(5, rows - 10);
    const start = scrollOffset(cursor, list.length, height);
    const labelW = Math.min(44, Math.max(20, ...list.map((p) => pickLabel(p).length + 2)));
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>{browse ? "All teams and projects" : "Which projects do you work on?"}</Text>
        <Text dimColor>Each pick lists its issues in alto and gets a repo agents work in.</Text>
        <Text dimColor>Whole team: any of its issues not in a picked project.</Text>
        <Text dimColor>{browse ? "Includes ones with nothing assigned to you yet." : "From your Linear issues; ones in progress or with work done in 30d are preselected."}</Text>
        <Text dimColor>
          {filtering || filter ? <Text color={filtering ? accent : undefined}>/{filter}{filtering ? "▏" : ""}  </Text> : null}
          {selected.size} selected
        </Text>
        <Box flexDirection="column" marginTop={1}>
          {list.length === 0 && <Text dimColor>  {filter ? "Nothing matches" : "No assigned issues in the last 30 days: tab to browse all"}</Text>}
          {list.slice(start, start + height).map((p, i) => {
            const on = start + i === cursor;
            const picked = selected.has(pickKey(p));
            return (
              <Box key={pickKey(p)} backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                <Text color={picked ? accent : "gray"}>{picked ? "[x] " : "[ ] "}</Text>
                <Box width={labelW}>
                  <Text bold={on}>{truncate(pickLabel(p), labelW - 1)}</Text>
                </Box>
                <Text dimColor>{p.open || p.done ? `${String(p.open).padStart(2)} open · ${String(p.done).padStart(2)} done in 30d` : ""}</Text>
              </Box>
            );
          })}
        </Box>
        {status}
        <Hint>{filtering ? "type to search · enter done · esc clear" : `space toggle · tab ${browse ? "recommended" : "browse all"} · / search · enter next · esc quit`}</Hint>
      </Box>
    );
  }

  if (step === "repos") {
    const labelW = Math.min(36, Math.max(16, ...entries.map((e) => pickLabel(e.pick).length + 2)));
    const height = Math.max(5, rows - 9);
    const start = scrollOffset(cursor, entries.length, height);
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>Where's the code for each?</Text>
        <Text dimColor>Agents work on its issues in this repo, one worktree per issue.</Text>
        <Text dimColor>Their tabs open in a Rex session of this name.</Text>
        <Text dimColor>Suggested from PR links and folder names under ~/Projects, ~/code, ~/src, ~/dev.</Text>
        <Box marginTop={1}>
          <Text dimColor>{"  " + "".padEnd(labelW) + "Repo".padEnd(46) + "Rex session"}</Text>
        </Box>
        {entries.slice(start, start + height).map((e, i) => {
          const on = start + i === cursor;
          const found = !!e.repo.text.trim() && existsSync(tildePath(e.repo.text));
          return (
            <Box key={pickKey(e.pick)} backgroundColor={on ? selectedBg : undefined} width={width - 2}>
              <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
              <Box width={labelW}>
                <Text bold={on}>{truncate(pickLabel(e.pick), labelW - 1)}</Text>
              </Box>
              <Box width={46}>
                <Text color={found ? "green" : "red"}>{found ? "✓ " : "✗ "}</Text>
                <Field d={e.repo} on={on && field === "repo"} placeholder="type a path" />
              </Box>
              <Field d={e.session} on={on && field === "session"} />
            </Box>
          );
        })}
        {status}
        <Hint>type to edit · tab repo/session · ↑↓ move · enter review · esc back</Hint>
      </Box>
    );
  }

  if (step === "agent") {
    const rowsShown: { label: string; note: string; installed: boolean }[] = [
      ...agents.map((a) => ({ label: a.label, note: a.path ? tildify(a.path) : `${a.bin} isn't on your PATH`, installed: !!a.path })),
      ...(customAgent ? [{ label: "Custom (from config.json)", note: customAgent, installed: true }] : []),
    ];
    const picked = agents[agent];
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>Which agent should work on your issues?</Text>
        <Text dimColor>alto opens it in a new tab with the issue as its prompt. Change it later in Settings.</Text>
        <Text dimColor>{agents.some((a) => a.path) ? "Preselected from the agent CLIs on your PATH." : "No agent CLI found on your PATH; install one before launching issues."}</Text>
        <Box flexDirection="column" marginTop={1}>
          {rowsShown.map((r, i) => {
            const on = i === agent;
            return (
              <Box key={r.label} backgroundColor={on ? selectedBg : undefined} width={width - 2}>
                <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
                <Text color={r.installed ? "green" : "gray"}>{r.installed ? "✓ " : "· "}</Text>
                <Box width={28}>
                  <Text bold={on} color={on ? accent : r.installed ? undefined : "gray"}>
                    {r.label}
                  </Text>
                </Box>
                <Text dimColor>{truncate(r.note, width - 36)}</Text>
              </Box>
            );
          })}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>Runs: {agentCommand}</Text>
          {picked && !picked.path && <Text color="yellow">{picked.bin} isn't installed yet</Text>}
          {picked?.bin !== "claude" && <Text dimColor>Resume and pane status work with Claude Code only</Text>}
        </Box>
        {status}
        <Hint>↑↓ choose · enter review · esc back</Hint>
      </Box>
    );
  }

  if (step === "review") {
    const json = JSON.stringify(written(), null, 2).split("\n");
    const height = Math.max(5, rows - 8);
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text>
          <Text bold>Write to {tildify(CONFIG_PATH)}?</Text>
          <Text dimColor>  Replaces projects and the agent; other settings stay.</Text>
        </Text>
        <Box flexDirection="column" marginTop={1}>
          {json.slice(0, height).map((l, i) => (
            <Text key={i} color="gray">
              {l}
            </Text>
          ))}
          {json.length > height && <Text dimColor>… {json.length - height} more lines</Text>}
        </Box>
        {status}
        <Hint>enter write · esc back</Hint>
      </Box>
    );
  }

  if (step === "rex")
    return (
      <Box flexDirection="column" paddingX={1} width={width}>
        {title}
        <Text bold>Install the Rex keybindings?</Text>
        <Text dimColor>ctrl+0 or hyper+1 jump back to alto from anywhere in Rex; cmd+t opens a tab in the project's repo.</Text>
        <Text dimColor>Links rex/alto.lua into ~/.config/rex and adds require("alto") to init.lua.</Text>
        {status}
        <Hint>y install · n skip</Hint>
      </Box>
    );

  return (
    <Box flexDirection="column" paddingX={1} width={width}>
      {title}
      <Text color="green">✓ Saved {entries.length} project{entries.length === 1 ? "" : "s"} to {tildify(CONFIG_PATH)}</Text>
      {wroteRex && <Text color="green">✓ Rex keybindings installed</Text>}
      <Box flexDirection="column" marginTop={1}>
        <Text bold>Next</Text>
        {checks?.find((c) => c.name === "Rex")?.ok === false && <Text dimColor>· Turn on Rex → Settings → Rex Server → Remote Control</Text>}
        {wroteRex === false && <Text dimColor>· Rex keybindings: run `alto init` again, or see the README</Text>}
        <Text dimColor>· Status line hint: see the README</Text>
        <Text dimColor>· Run `alto init` any time to add or remove projects</Text>
      </Box>
      <Hint>enter done</Hint>
    </Box>
  );
}
