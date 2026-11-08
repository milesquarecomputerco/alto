import { LinearClient } from "@linear/sdk";

export type Issue = {
  id: string;
  identifier: string;
  title: string;
  url: string;
  branchName: string;
  updatedAt: string;
  /** 0 none, 1 urgent … 4 low */
  priority: number;
  /** Linear's manual order within a priority; breaks ties when a view is ordered by priority */
  prioritySortOrder: number;
  state: { name: string; type: string };
  team: string;
  project: string | null;
  labels: string[];
  subIssues: { done: number; total: number };
  prs: number;
  /** GitHub PR links, newest first. Linear's own review URL isn't exposed by the public API. */
  prUrls: string[];
  /** Sub-issues in Linear's order; empty on sub-issues themselves. */
  children: Issue[];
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
      first: 250
      orderBy: updatedAt
      # Top-level only, like Linear's views; sub-issues show as progress on the parent.
      filter: { assignee: { isMe: { eq: true } }, state: { type: { in: ["started", "unstarted", "backlog"] } }, parent: { null: true } }
    ) {
      nodes {
        ...AltoIssueFields
        children { nodes { ...AltoIssueFields subIssueSortOrder } }
      }
    }
  }

  fragment AltoIssueFields on Issue {
    id identifier title url branchName updatedAt priority prioritySortOrder
    state { name type }
    team { key }
    project { name }
    labels { nodes { name } }
    attachments { nodes { sourceType url createdAt } }
  }
`;

type RawIssue = {
  id: string; identifier: string; title: string; url: string; branchName: string; updatedAt: string; priority: number; prioritySortOrder: number;
  state: { name: string; type: string };
  team: { key: string };
  project: { name: string } | null;
  labels: { nodes: { name: string }[] };
  attachments: { nodes: { sourceType: string | null; url: string; createdAt: string }[] };
  children?: { nodes: (RawIssue & { subIssueSortOrder: number | null })[] };
};

const isClosed = (i: { state: { type: string } }) => i.state.type === "completed" || i.state.type === "canceled";

function toIssue(n: RawIssue, parentProject: string | null = null): Issue {
  const project = n.project?.name ?? parentProject; // sub-issues usually have no project; use the parent's
  const children = [...(n.children?.nodes ?? [])]
    .sort((a, b) => (a.subIssueSortOrder ?? 0) - (b.subIssueSortOrder ?? 0))
    .map((c) => toIssue(c, project));
  return {
    id: n.id,
    identifier: n.identifier,
    title: n.title,
    url: n.url,
    branchName: n.branchName,
    updatedAt: n.updatedAt,
    priority: n.priority,
    prioritySortOrder: n.prioritySortOrder,
    state: n.state,
    team: n.team.key,
    project,
    labels: n.labels.nodes.map((l) => l.name),
    subIssues: { total: children.length, done: children.filter(isClosed).length },
    prs: n.attachments.nodes.filter((a) => a.sourceType === "github").length,
    prUrls: n.attachments.nodes
      .filter((a) => a.sourceType === "github" && a.url.includes("/pull/"))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((a) => a.url),
    children,
  };
}

export async function fetchIssues(): Promise<Issue[]> {
  const res = await linear().client.rawRequest<{ issues: { nodes: RawIssue[] } }, Record<string, never>>(ISSUES_QUERY);
  return res.data!.issues.nodes.map((n) => toIssue(n));
}

/** Moves the issue to its team's first "started" state (In Progress). No-op if already started. */
export async function markInProgress(issue: Issue) {
  if (issue.state.type === "started") return;
  const team = await linear().team(issue.team);
  const states = await team.states({ filter: { type: { eq: "started" } } });
  const target = [...states.nodes].sort((a, b) => a.position - b.position)[0];
  if (target) await linear().updateIssue(issue.id, { stateId: target.id });
}
