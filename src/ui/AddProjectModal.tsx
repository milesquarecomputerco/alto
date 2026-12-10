// Add a project without leaving alto (SIDE-260): the palette picks the team/project, this confirms its repo and session.
import { Box, Text } from "ink";
import { kindNote, pathKind, type Pick } from "../init.ts";
import { type Draft } from "./CaptureModal.tsx";
import { Field } from "./InitView.tsx";
import { accent } from "./theme.tsx";

export type AddProject = {
  pick: Pick;
  /** As the picker showed it: "SIDE (other issues)" */
  label: string;
  repo: Draft;
  session: Draft;
  field: "repo" | "session";
  /** How the prefilled repo was found; shown while the path is unchanged. */
  suggested?: { path: string; source: string };
  /** `gh` is installed, so `c` can clone the repo its PRs came from. */
  canClone: boolean;
};

/** The GitHub repo `c` would clone: only while the folder field is empty. */
export const cloneableRepo = (a: AddProject) => (a.canClone && !a.repo.text.trim() ? a.pick.repos[0] : undefined);

export function AddProjectModal({ add, width }: { add: AddProject; width: number }) {
  const kind = pathKind(add.repo.text);
  const source = add.suggested && add.repo.text === add.suggested.path ? add.suggested.source : "";
  const gh = cloneableRepo(add);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} width={width}>
      <Box>
        <Text bold color={accent}>
          Add project
        </Text>
        <Text>  {add.label}</Text>
      </Box>
      <Box marginTop={1}>
        <Box width={14}>
          <Text dimColor>Folder</Text>
        </Box>
        <Text color={kind ? "green" : "red"}>{kind ? "✓ " : "✗ "}</Text>
        <Field d={add.repo} on={add.field === "repo"} placeholder="not found: type a path" />
        {source && <Text dimColor>  {source}</Text>}
      </Box>
      <Box>
        <Box width={14}>
          <Text dimColor>Rex session</Text>
        </Box>
        <Text>{"  "}</Text>
        <Field d={add.session} on={add.field === "session"} />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>{kind ? `✓ ${kindNote(add.repo.text)}` : "A git repo (a worktree per issue), a folder of repos, or any folder (agents work in it directly)."}</Text>
      </Box>
      <Text dimColor>Agents run in tabs of this Rex session.</Text>
      <Text dimColor>
        {`enter save · tab ${add.field === "repo" ? "complete/session" : "folder"}${gh && add.field === "repo" ? ` · c clone ${gh}` : ""} · esc cancel`}
      </Text>
    </Box>
  );
}
