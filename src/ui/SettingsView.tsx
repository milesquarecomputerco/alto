import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { Box, Text } from "ink";
import { AGENTS, type Config, type PrTarget } from "../config.ts";
import { accent, selectedBg } from "./theme.tsx";

export const PR_TARGETS: { id: PrTarget; label: string }[] = [
  { id: "github", label: "GitHub" },
  { id: "linear", label: "Linear" },
];

export type SettingRow = {
  id: "agent" | "pr";
  label: string;
  options: string[];
  /** Index into options; -1 when the config holds a value no option matches (a custom agentCommand). */
  selected: number;
  /** Footer lines for the selected row. */
  help: { text: string; color?: string }[];
};

const onPath = (bin: string) => (process.env.PATH ?? "").split(delimiter).some((dir) => dir && existsSync(join(dir, bin)));

export function settingsRows(config: Config): SettingRow[] {
  const agent = AGENTS.findIndex((a) => a.command === config.agentCommand);
  const preset = AGENTS[agent];
  const agentHelp: SettingRow["help"] = [{ text: `Runs: ${config.agentCommand}` }];
  if (preset && !onPath(preset.bin)) agentHelp.push({ text: `${preset.bin} isn't on your PATH`, color: "yellow" });
  if (preset?.bin !== "claude") agentHelp.push({ text: "Resume and pane status work with Claude Code only", color: "gray" });
  const pr = PR_TARGETS.findIndex((t) => t.id === config.prTarget);
  return [
    { id: "agent", label: "Default agent", options: AGENTS.map((a) => a.label), selected: agent, help: agentHelp },
    {
      id: "pr",
      label: "Open PRs in",
      options: PR_TARGETS.map((t) => t.label),
      selected: pr,
      help: [
        {
          text:
            config.prTarget === "linear"
              ? "O and PR rows open Linear's review page; GitHub when Linear hasn't synced the PR"
              : "O and PR rows open the PR on GitHub",
        },
      ],
    },
  ];
}

const LABEL_WIDTH = 18;

export function SettingsView({ rows, cursor, width }: { rows: SettingRow[]; cursor: number; width: number }) {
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
            {r.options.map((o, j) => (
              <Box key={o} marginRight={3}>
                <Text color={j === r.selected ? accent : "gray"} bold={j === r.selected}>
                  {j === r.selected ? "● " : "○ "}
                  {o}
                </Text>
              </Box>
            ))}
            {r.selected < 0 && <Text color="yellow">● Custom</Text>}
          </Box>
        );
      })}
    </Box>
  );
}

export function SettingsFooter({ row }: { row?: SettingRow }) {
  if (!row) return <Text dimColor>Nothing selected</Text>;
  return (
    <Box flexDirection="column">
      {row.help.map((h) => (
        <Text key={h.text} color={h.color ?? "gray"}>
          {h.text}
        </Text>
      ))}
    </Box>
  );
}
