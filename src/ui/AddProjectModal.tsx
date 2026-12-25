// Add a project without leaving alto (SIDE-260): the palette picks the team/project, this confirms its folder, GitHub
// repo and session, and shows what `enter` will create (SIDE-428).
import { basename } from "node:path";
import { Box, Text } from "ink";
import { kindNote, type Pick } from "../init.ts";
import { cleanPath, type FolderPlan, planFolder } from "../newproject.ts";
import { type Draft } from "./CaptureModal.tsx";
import { Field } from "./InitView.tsx";
import { accent, truncate } from "./theme.tsx";

export type AddProject = {
  pick: Pick;
  /** As the picker showed it: "SIDE (rest of team)" */
  label: string;
  /** The Linear project doesn't exist yet */
  isNew: boolean;
  repo: Draft;
  session: Draft;
  field: "repo" | "github" | "session";
  /** How the prefilled repo was found; shown while the path is unchanged. */
  suggested?: { path: string; source: string };
  /** `gh` is installed, so alto can clone or create the repo. */
  canClone: boolean;
  /** My choice on the GitHub row; unset follows `wantsGithub`'s default. */
  github?: boolean;
  /** Whether I have a GitHub repo with the new folder's name, once checked. */
  remote?: { name: string; repo?: string };
  /** The step running after enter; keys are ignored until it's done. */
  busy?: string;
};

/** The GitHub repo `c` would clone: only while the folder field is empty. */
export const cloneableRepo = (a: AddProject) => (a.canClone && !a.repo.text.trim() ? a.pick.repos[0] : undefined);

export const folderPlan = (a: AddProject): FolderPlan =>
  planFolder(a.repo.text, a.remote?.name === basename(cleanPath(a.repo.text)) ? a.remote.repo : undefined);

/** Whether enter puts the folder on GitHub: a new folder unless turned off, one that's already there only when turned on. */
export const wantsGithub = (a: AddProject, plan = folderPlan(a)) => a.canClone && (a.github ?? plan.kind === "create");

/** The GitHub row is a choice: a new folder, or a git repo that isn't on GitHub. */
export const canToggleGithub = (a: AddProject, plan = folderPlan(a)) =>
  a.canClone && (plan.kind === "create" || (plan.kind === "exists" && plan.isRepo && !plan.origin));

type Mark = "✓" | "+" | "✗" | "·";
const MARK_COLOR: Record<Mark, string | undefined> = { "✓": "green", "+": accent, "✗": "red", "·": undefined };

function Row({ name, mark, children, note }: { name: string; mark?: Mark; children: React.ReactNode; note?: string }) {
  return (
    <Box>
      <Box width={14} flexShrink={0}>
        <Text dimColor>{name}</Text>
      </Box>
      <Box width={2} flexShrink={0}>{mark && <Text color={MARK_COLOR[mark]}>{mark}</Text>}</Box>
      {children}
      {note && <Text dimColor>  {note}</Text>}
    </Box>
  );
}

export function AddProjectModal({ add, width }: { add: AddProject; width: number }) {
  const plan = folderPlan(add);
  const github = wantsGithub(add, plan);
  const toggle = canToggleGithub(add, plan);
  const on = add.field === "github" && toggle;
  const name = basename(cleanPath(add.repo.text));
  const source = add.suggested && add.repo.text === add.suggested.path ? add.suggested.source : "";
  const gh = cloneableRepo(add);
  const cloning = plan.kind === "create" && github && plan.remote;
  const creates = add.isNew || plan.kind === "create" || (toggle && github);

  const [ghMark, ghText, ghNote]: [Mark, string, string] =
    plan.kind === "exists" && plan.origin ? ["✓", plan.origin, ""]
    : toggle && !github ? ["·", "none", plan.kind === "create" ? "a plain folder: no branches or PRs" : "not on GitHub"]
    : cloning ? ["✓", plan.remote!, "already on GitHub"]
    : toggle ? ["+", name, "new, private"]
    : ["·", "none", add.canClone ? "" : "gh isn't installed"];

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} width={width}>
      <Box marginBottom={1}>
        <Text bold color={accent}>Add project</Text>
        <Text>  {add.label}</Text>
      </Box>
      <Row name="Linear" mark={add.isNew ? "+" : "✓"} note={add.isNew ? "new project" : ""}>
        <Text>{truncate(add.pick.project ?? add.pick.teamName, width - 34)}</Text>
      </Row>
      <Row name="Folder" mark={plan.kind === "exists" ? "✓" : plan.kind === "create" ? "+" : "✗"} note={source || (cloning ? "clone" : plan.kind === "create" ? "new" : "")}>
        <Field d={add.repo} on={add.field === "repo"} placeholder="not found: type a path" />
      </Row>
      {plan.kind !== "invalid" && (
        <Row name="GitHub" mark={ghMark} note={ghNote}>
          <Text inverse={on}>{ghText}</Text>
        </Row>
      )}
      <Row name="Rex session">
        <Field d={add.session} on={add.field === "session"} />
      </Row>
      <Box marginTop={1}>
        <Text dimColor>
          {plan.kind === "exists" ? kindNote(add.repo.text)
          : plan.kind === "create" ? "Agents run in tabs of this Rex session."
          : "An existing folder, or a new one in a folder that exists."}
        </Text>
      </Box>
      {add.busy ? (
        <Text color={accent}>{add.busy}</Text>
      ) : (
        <Text dimColor>
          {`enter ${creates ? "create" : "save"} · tab ${add.field === "repo" ? "complete/next" : "next"}${on ? " · space GitHub on/off" : ""}${gh && add.field === "repo" ? ` · c clone ${gh}` : ""} · esc cancel`}
        </Text>
      )}
    </Box>
  );
}
