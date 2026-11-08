import { LinearClient } from "@linear/sdk";

export type Issue = {
  id: string;
  identifier: string;
  title: string;
  url: string;
  branchName: string;
  updatedAt: string;
  completedAt: string | null;
  /** 0 none, 1 urgent … 4 low */
  priority: number;
  /** Linear's manual order within a priority; breaks ties when a view is ordered by priority */
  prioritySortOrder: number;
  /** `color` is the status color set in Linear (hex) */
  state: { name: string; type: string; color?: string };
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

const ISSUE_FIELDS = /* GraphQL */ `
  fragment AltoIssueFields on Issue {
    id identifier title url branchName updatedAt completedAt priority prioritySortOrder
    state { name type color }
    team { key }
    project { name }
    labels { nodes { name } }
    attachments { nodes { sourceType url createdAt } }
  }
`;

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

  ${ISSUE_FIELDS}
`;

// Sub-issues included: a finished sub-issue is progress worth listing.
const DONE_QUERY = /* GraphQL */ `
  query AltoDone($since: DateTimeOrDuration!) {
    issues(first: 250, orderBy: updatedAt, filter: { assignee: { isMe: { eq: true } }, completedAt: { gte: $since } }) {
      nodes { ...AltoIssueFields parent { project { name } } }
    }
  }
  ${ISSUE_FIELDS}
`;

type RawIssue = {
  id: string; identifier: string; title: string; url: string; branchName: string; updatedAt: string; completedAt: string | null; priority: number; prioritySortOrder: number;
  state: { name: string; type: string; color: string };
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
    completedAt: n.completedAt,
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

/** Issues I completed since `since`, newest first. */
export async function fetchDoneSince(since: Date): Promise<Issue[]> {
  type Raw = RawIssue & { parent: { project: { name: string } | null } | null };
  const res = await linear().client.rawRequest<{ issues: { nodes: Raw[] } }, { since: string }>(DONE_QUERY, { since: since.toISOString() });
  return res.data!.issues.nodes.map((n) => toIssue(n, n.parent?.project?.name ?? null));
}

export type IssueEvent = { identifier: string; title: string; team: string; project: string | null; at: string; event: "created" | "completed" | "canceled" };

const ACTIVITY_QUERY = /* GraphQL */ `
  query AltoActivity($start: DateTimeOrDuration!, $end: DateTimeOrDuration!) {
    created: issues(first: 250, filter: { creator: { isMe: { eq: true } }, createdAt: { gte: $start, lt: $end } }) {
      nodes { ...AltoEventFields }
    }
    closed: issues(
      first: 250
      filter: { assignee: { isMe: { eq: true } }, or: [{ completedAt: { gte: $start, lt: $end } }, { canceledAt: { gte: $start, lt: $end } }] }
    ) {
      nodes { ...AltoEventFields }
    }
  }
  fragment AltoEventFields on Issue {
    identifier title createdAt completedAt canceledAt
    team { key }
    project { name }
    parent { project { name } }
  }
`;

/** Issues I created, and issues of mine completed or canceled, in [start, end). Includes sub-issues. */
export async function fetchIssueActivity(start: Date, end: Date): Promise<IssueEvent[]> {
  type Raw = {
    identifier: string; title: string; createdAt: string; completedAt: string | null; canceledAt: string | null;
    team: { key: string }; project: { name: string } | null; parent: { project: { name: string } | null } | null;
  };
  const res = await linear().client.rawRequest<{ created: { nodes: Raw[] }; closed: { nodes: Raw[] } }, { start: string; end: string }>(ACTIVITY_QUERY, {
    start: start.toISOString(),
    end: end.toISOString(),
  });
  const base = (n: Raw) => ({ identifier: n.identifier, title: n.title, team: n.team.key, project: n.project?.name ?? n.parent?.project?.name ?? null });
  return [
    ...res.data!.created.nodes.map((n): IssueEvent => ({ ...base(n), at: n.createdAt, event: "created" })),
    ...res.data!.closed.nodes.map((n): IssueEvent =>
      n.completedAt ? { ...base(n), at: n.completedAt, event: "completed" } : { ...base(n), at: n.canceledAt!, event: "canceled" },
    ),
  ];
}

/** Moves the issue to its team's first "started" state (In Progress). No-op if already started. */
export async function markInProgress(issue: Issue) {
  if (issue.state.type === "started") return;
  const team = await linear().team(issue.team);
  const states = await team.states({ filter: { type: { eq: "started" } } });
  const target = [...states.nodes].sort((a, b) => a.position - b.position)[0];
  if (target) await linear().updateIssue(issue.id, { stateId: target.id });
}

/** Current state type (e.g. "completed") for each identifier. Unknown IDs are left out. */
export async function fetchStateTypes(identifiers: string[]): Promise<Map<string, string>> {
  type Node = { identifier: string; state: { type: string } } | null;
  const query = (ids: string[]) =>
    linear().client.rawRequest<Record<string, Node>, Record<string, never>>(
      `query AltoStates { ${ids.map((id, i) => `i${i}: issue(id: ${JSON.stringify(id)}) { identifier state { type } }`).join("\n")} }`,
    );
  const toMap = (nodes: Node[]) => new Map(nodes.filter((n): n is NonNullable<Node> => !!n).map((n) => [n.identifier, n.state.type]));
  if (!identifiers.length) return new Map();
  try {
    return toMap(Object.values((await query(identifiers)).data ?? {}));
  } catch {
    // One unknown ID (say, a pane labeled "ABC-1" by hand) fails the whole batch; retry one at a time.
    const each = await Promise.all(identifiers.map((id) => query([id]).then((r) => r.data?.i0 ?? null, () => null)));
    return toMap(each);
  }
}

export const isFinished = (stateType: string) => stateType === "completed" || stateType === "canceled";
