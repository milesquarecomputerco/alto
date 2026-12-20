import { Box, Text } from "ink";
import { AGENTS, claudeBin, type Config, EXPERIMENTAL_AGENT_NOTE, findBin, type LandMode, type PrTarget, type ProjectConfig, resolveClaude } from "../config.ts";
import { type Draft } from "./CaptureModal.tsx";
import { Field } from "./InitView.tsx";
import { BACKLOG_SCOPES } from "../linear.ts";
import { accent, selectedBg, muted } from "./theme.tsx";
import { rexKey } from "../keys.ts";
import { projectLandDecision } from "../launch.ts";

export const PR_TARGETS: { id: PrTarget; label: string }[] = [
  { id: "github", label: "GitHub" },
  { id: "linear", label: "Linear" },
  { id: "terminal", label: "Terminal browser" },
];

export const LAND_MODES: { id: LandMode; label: string }[] = [
  { id: "pr", label: "Pull request" },
  { id: "local", label: "Local" },
];

export const BROWSER_SPLITS = [
  { zoom: false, label: "Beside agent" },
  { zoom: true, label: "Maximized" },
];

const PR_HELP: Record<PrTarget, string> = {
  github: "O and PR rows open the PR on GitHub",
  linear: "O and PR rows open Linear's review page; GitHub when Linear hasn't synced the PR",
  terminal: `O, PR rows and ${rexKey("cmd+shift+r")} open Linear's review page (GitHub until it syncs) in a terminal-browser split beside the agent`,
};

export type SettingRow = {
  id: "agent" | "claude" | "land" | "pr" | "review" | "conflicts" | "zoom" | "scope" | "backlog" | "demo";
  label: string;
  options: string[];
  /** Index into options; -1 when the config holds a value no option matches (a custom agentCommand). */
  selected: number;
  /** A text row (enter edits it) shows this value instead of options. */
  text?: string;
  /** Footer lines for the selected row. */
  help: { text: string; color?: string }[];
};

export function settingsRows(config: Config): SettingRow[] {
  const agent = AGENTS.findIndex((a) => a.command === config.agentCommand);
  const preset = AGENTS[agent];
  const agentHelp: SettingRow["help"] = [{ text: `Runs: ${config.agentCommand}` }];
  if (preset && !(preset.bin === "claude" ? resolveClaude(claudeBin(config)) : findBin(preset.bin))) agentHelp.push({ text: `${preset.bin} isn't on your PATH`, color: "yellow" });
  if (preset?.bin !== "claude") agentHelp.push({ text: EXPERIMENTAL_AGENT_NOTE, color: muted });
  const claude = resolveClaude(claudeBin(config));
  const claudeHelp: SettingRow["help"] = [
    { text: "The Claude Code CLI that agents, capture, the brief and logs run. Enter to edit; empty means claude on your PATH" },
    claude ? { text: `Found: ${claude}` } : { text: `${config.claudePath} not found`, color: "yellow" },
    { text: "An alias won't work: use the file it runs (`type claude` shows it)", color: muted },
  ];
  const pr = PR_TARGETS.findIndex((t) => t.id === config.prTarget);
  const prHelp: SettingRow["help"] = [{ text: PR_HELP[config.prTarget] ?? PR_HELP.github }];
  const missing = { text: "terminal-browser isn't installed (brew install terminal-browser)", color: "yellow" };
  if (config.prTarget === "terminal" && !findBin("terminal-browser")) prHelp.push(missing);
  if (!findBin("gh")) prHelp.push({ text: "gh isn't installed: PR status, Today's PR rows and merging are off (brew install gh, then `alto doctor`)", color: "yellow" });
  const reviewHelp: SettingRow["help"] = [
    { text: "When a launched issue's PR syncs to Linear, open its review page in a terminal-browser split beside the agent, once per PR" },
  ];
  if (config.autoOpenReview && !findBin("terminal-browser")) reviewHelp.push(missing);
  const overrides = config.projects.filter((p) => p.land && p.land !== config.land).map((p) => p.session);
  const landHelp: SettingRow["help"] = [
    config.land === "local"
      ? { text: "Agents commit on the issue's branch without pushing or opening a PR. M rebases the branch onto your local default branch and marks the issue Done" }
      : { text: "Agents push the issue's branch and open a PR. M merges it" },
    { text: "Applies to agents launched or resumed from now on. Local needs a worktree in a single repo; other projects keep PRs", color: muted },
  ];
  if (overrides.length) landHelp.push({ text: `Set per project in config.json ("land"): ${overrides.join(", ")}`, color: muted });
  const blocked = config.projects.flatMap((p) => projectLandDecision(p, config).why ?? []);
  if (blocked.length) landHelp.push({ text: `Can't land locally, so these keep PRs: ${blocked.join("; ")}`, color: "yellow" });
  const demos = config.projects.filter((p) => p.demo).map((p) => p.session);
  const demoHelp: SettingRow["help"] = [{ text: "On: Issues, Backlog, Sessions and Today show only projects marked \"demo\": true in config.json. Off: they hide them" }];
  demoHelp.push(demos.length ? { text: `Demo projects: ${demos.join(", ")}` } : { text: "No project is marked \"demo\": true", color: "yellow" });
  return [
    { id: "agent", label: "Default agent", options: AGENTS.map((a) => a.label), selected: agent, help: agentHelp },
    { id: "claude", label: "Claude CLI", options: [], selected: 0, text: config.claudePath, help: claudeHelp },
    { id: "land", label: "Landing", options: LAND_MODES.map((m) => m.label), selected: LAND_MODES.findIndex((m) => m.id === config.land), help: landHelp },
    {
      id: "pr",
      label: "Open PRs in",
      options: PR_TARGETS.map((t) => t.label),
      selected: pr,
      help: prHelp,
    },
    { id: "review", label: "Auto-open review", options: ["Off", "On"], selected: config.autoOpenReview ? 1 : 0, help: reviewHelp },
    {
      id: "conflicts",
      label: "Auto-fix conflicts",
      options: ["Off", "On"],
      selected: config.autoFixConflicts ? 1 : 0,
      help: [
        { text: "When one of your open PRs has merge conflicts, have its issue's agent merge the default branch in and fix them, like C" },
        { text: "Once per conflict. No agent open: starts one in a background tab. Skips paused issues and agents waiting on you", color: muted },
      ],
    },
    {
      id: "zoom",
      label: "Browser splits",
      options: BROWSER_SPLITS.map((s) => s.label),
      selected: config.zoomBrowser ? 1 : 0,
      help: [{ text: `How the PR (with Terminal browser), ${rexKey("cmd+shift+b")}'s preview and auto-opened reviews (unless you're in that tab) open. ${rexKey("cmd+shift+option+r")} opens the PR the other way` }],
    },
    {
      id: "scope",
      label: "Issues scope",
      options: ["Mine", "Cycle"],
      selected: config.issuesScope === "cycle" ? 1 : 0,
      help: [
        { text: "Mine: issues assigned to you. Cycle: your teams' current cycle, everyone's issues, unassigned first" },
        { text: "v in Issues switches for this session. Teams without cycles stay on Mine", color: muted },
      ],
    },
    {
      id: "backlog",
      label: "Backlog scope",
      options: BACKLOG_SCOPES.map((s) => s.label),
      selected: BACKLOG_SCOPES.findIndex((s) => s.id === config.backlogScope),
      help: [
        { text: "Whose backlog issues Backlog starts on: assigned to you, unassigned, or everyone's in your configured teams and projects" },
        { text: "v in Backlog switches it for the session. enter or b on an issue that isn't yours assigns it to you first", color: muted },
      ],
    },
    { id: "demo", label: "Demo mode", options: ["Off", "On"], selected: config.demoMode ? 1 : 0, help: demoHelp },
  ];
}

const LABEL_WIDTH = 18;

/** `projects`: listed under the settings, with `a` to add one. */
/** `editing`: the text row under the cursor being edited. */
export function SettingsView({ rows, cursor, width, projects, editing }: { rows: SettingRow[]; cursor: number; width: number; projects: ProjectConfig[]; editing?: Draft | null }) {
  return (
    <Box flexDirection="column">
      {rows.map((r, i) => {
        const on = i === cursor;
        return (
          <Box key={r.id} width={width} backgroundColor={on ? selectedBg : undefined}>
            <Text color={on ? accent : undefined}>{on ? "› " : "  "}</Text>
            <Box width={LABEL_WIDTH}>
              <Text bold={on}>{r.label}</Text>
            </Box>
            {r.text !== undefined && (on && editing ? <Field d={editing} on placeholder="claude" /> : <Text color={accent}>{r.text}</Text>)}
            {r.options.map((o, j) => (
              <Box key={o} marginRight={3}>
                <Text color={j === r.selected ? accent : muted} bold={j === r.selected}>
                  {j === r.selected ? "● " : "○ "}
                  {o}
                </Text>
              </Box>
            ))}
            {r.selected < 0 && <Text color="yellow">● Custom</Text>}
          </Box>
        );
      })}
      <Box marginTop={1}>
        <Text bold>{"  Projects".padEnd(LABEL_WIDTH + 2)}</Text>
        <Text dimColor>a add</Text>
      </Box>
      {projects.map((p) => (
        <Box key={`${p.team}/${p.project ?? ""}`} width={width}>
          <Text>{"  "}</Text>
          <Box width={LABEL_WIDTH}>
            <Text>{p.session}</Text>
          </Box>
          <Text dimColor>
            {p.project ? `${p.team} / ${p.project}` : `${p.team} (team)`} · {p.repo}
          </Text>
        </Box>
      ))}
      {!projects.length && <Text dimColor>{"  "}None yet: a adds one</Text>}
    </Box>
  );
}

export function SettingsFooter({ row }: { row?: SettingRow }) {
  if (!row) return <Text dimColor>Nothing selected</Text>;
  return (
    <Box flexDirection="column">
      {row.help.map((h) => (
        <Text key={h.text} color={h.color ?? muted}>
          {h.text}
        </Text>
      ))}
    </Box>
  );
}
