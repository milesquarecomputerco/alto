import { LinearClient } from "@linear/sdk";

export type Issue = {
  id: string;
  identifier: string;
  title: string;
  url: string;
  branchName: string;
  updatedAt: string;
  state: { name: string; type: string };
  team: string;
  project: string | null;
  labels: string[];
  subIssues: { done: number; total: number };
  prs: number;
};

let client: LinearClient | undefined;
function linear() {
  const apiKey = process.env.LINEAR_API_KEY;
  if (!apiKey) throw new Error("Add LINEAR_API_KEY=… to ~/.config/alto/.env (Linear → Settings → Security & access → Personal API keys)");
  return (client ??= new LinearClient({ apiKey }));
}

// One raw query instead of the SDK's lazy getters, which cost a request per relation.
const ISSUES_QUERY = /* GraphQL */ `
  query AltoIssues {
    issues(
      first: 100
      orderBy: updatedAt
      # Top-level only, like Linear's Active view; sub-issues show as progress on the parent.
      filter: { assignee: { isMe: { eq: true } }, state: { type: { in: ["started", "unstarted"] } }, parent: { null: true } }
    ) {
      nodes {
        id identifier title url branchName updatedAt
        state { name type }
        team { key }
        project { name }
        labels { nodes { name } }
        children { nodes { state { type } } }
        attachments { nodes { sourceType } }
      }
    }
  }
`;

type RawIssue = {
  id: string; identifier: string; title: string; url: string; branchName: string; updatedAt: string;
  state: { name: string; type: string };
  team: { key: string };
  project: { name: string } | null;
  labels: { nodes: { name: string }[] };
  children: { nodes: { state: { type: string } }[] };
  attachments: { nodes: { sourceType: string | null }[] };
};

export async function fetchIssues(): Promise<Issue[]> {
  const res = await linear().client.rawRequest<{ issues: { nodes: RawIssue[] } }, Record<string, never>>(ISSUES_QUERY);
  return res.data!.issues.nodes.map((n) => ({
    id: n.id,
    identifier: n.identifier,
    title: n.title,
    url: n.url,
    branchName: n.branchName,
    updatedAt: n.updatedAt,
    state: n.state,
    team: n.team.key,
    project: n.project?.name ?? null,
    labels: n.labels.nodes.map((l) => l.name),
    subIssues: {
      total: n.children.nodes.length,
      done: n.children.nodes.filter((c) => c.state.type === "completed" || c.state.type === "canceled").length,
    },
    prs: n.attachments.nodes.filter((a) => a.sourceType === "github").length,
  }));
}

/** Moves the issue to its team's first "started" state (In Progress). No-op if already started. */
export async function markInProgress(issue: Issue) {
  if (issue.state.type === "started") return;
  const team = await linear().team(issue.team);
  const states = await team.states({ filter: { type: { eq: "started" } } });
  const target = [...states.nodes].sort((a, b) => a.position - b.position)[0];
  if (target) await linear().updateIssue(issue.id, { stateId: target.id });
}
