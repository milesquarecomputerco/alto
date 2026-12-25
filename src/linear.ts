import { LinearClient } from "@linear/sdk";
import type { BacklogScope } from "./config.ts";
import * as mcp from "./linear-mcp.ts";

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
  /** Assigned to me. Only sub-issues, Backlog issues outside the "mine" scope and cycle issues can be someone else's. */
  mine: boolean;
  /** Assignee's name, null when unassigned. Only set by the Backlog and cycle fetches. */
  assignee?: string | null;
};

export type { BacklogScope };
export const BACKLOG_SCOPES: { id: BacklogScope; label: string }[] = [
  { id: "mine", label: "Mine" },
  { id: "unassigned", label: "Unassigned" },
  { id: "all", label: "All" },
];

/** A configured team, or one project in it. */
export type IssueSource = { team: string; project?: string };

/** One source per team when a project entry covers the whole team; a team-wide entry covers its projects. */
export function backlogSources(projects: IssueSource[]): IssueSource[] {
  const wholeTeams = new Set(projects.filter((p) => !p.project).map((p) => p.team));
  const keyOf = (s: IssueSource) => `${s.team}\0${s.project ?? ""}`;
  const out = projects.filter((p) => !p.project || !wholeTeams.has(p.team)).map((p) => ({ team: p.team, project: p.project }));
  return [...new Map(out.map((s) => [keyOf(s), s])).values()];
}

let client: LinearClient | undefined;
function linear() {
  return (client ??= new LinearClient({ apiKey: process.env.LINEAR_API_KEY }));
}

/** An API key uses GraphQL (full fields); without one, alto goes through the Linear MCP (`alto login`). */
export const viaMcp = () => !process.env.LINEAR_API_KEY;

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
        children { nodes { ...AltoIssueFields subIssueSortOrder assignee { isMe } } }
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
  /** Queried on sub-issues, Backlog and cycle issues; other top-level issues are filtered to mine. `name` only on Backlog and cycle. */
  assignee?: { isMe: boolean; name?: string } | null;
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
    mine: n.assignee === undefined || !!n.assignee?.isMe,
    ...(n.assignee?.name !== undefined || n.assignee === null ? { assignee: n.assignee?.name ?? null } : {}),
  };
}

export async function fetchIssues(): Promise<Issue[]> {
  if (viaMcp()) return mcp.fetchIssues();
  const res = await linear().client.rawRequest<{ issues: { nodes: RawIssue[] } }, Record<string, never>>(ISSUES_QUERY);
  return res.data!.issues.nodes.map((n) => toIssue(n));
}

/** A team's active cycle. */
export type Cycle = { team: string; number: number; name: string | null; endsAt: string };
/** Active cycles of the configured teams that have one, and their open issues, every assignee. */
export type CycleData = { cycles: Cycle[]; issues: Issue[] };

const CYCLE_TEAMS_QUERY = /* GraphQL */ `
  query AltoCycleTeams($keys: [String!]) {
    teams(filter: { key: { in: $keys } }) { nodes { key cyclesEnabled activeCycle { id number name endsAt } } }
  }
`;

// Sub-issues included: a sub-issue can be in the cycle without its parent. One whose parent is too shows under it.
const CYCLE_ISSUES_QUERY = /* GraphQL */ `
  query AltoCycleIssues($cycles: [ID!], $after: String) {
    issues(first: 100, after: $after, orderBy: updatedAt, filter: { cycle: { id: { in: $cycles } }, state: { type: { in: ["started", "unstarted", "backlog"] } } }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        ...AltoIssueFields
        assignee { isMe name }
        parent { id project { name } }
        children { nodes { ...AltoIssueFields subIssueSortOrder assignee { isMe name } } }
      }
    }
  }

  ${ISSUE_FIELDS}
`;

/** Top-level rows of a cycle: issues whose parent isn't in it too. */
export const cycleTops = <T extends { id: string }>(rows: T[], parentOf: (r: T) => string | null | undefined) => {
  const ids = new Set(rows.map((r) => r.id));
  return rows.filter((r) => !ids.has(parentOf(r) ?? ""));
};

/** `teams`: team keys. Teams without cycles, or between cycles, are left out. */
export async function fetchCycle(teams: string[]): Promise<CycleData> {
  if (!teams.length) return { cycles: [], issues: [] };
  if (viaMcp()) return mcp.fetchCycle(teams);
  type RawTeam = { key: string; cyclesEnabled: boolean; activeCycle: { id: string; number: number; name: string | null; endsAt: string } | null };
  const t = await linear().client.rawRequest<{ teams: { nodes: RawTeam[] } }, { keys: string[] }>(CYCLE_TEAMS_QUERY, { keys: teams });
  const active = t.data!.teams.nodes.filter((n) => n.cyclesEnabled && n.activeCycle);
  if (!active.length) return { cycles: [], issues: [] };
  type Raw = RawIssue & { parent: { id: string; project: { name: string } | null } | null };
  const rows: Raw[] = [];
  let after: string | undefined;
  // 10 pages of 100 covers any real cycle; the cap stops a runaway loop.
  for (let page = 0; page < 10; page++) {
    type Res = { issues: { nodes: Raw[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    const res = await linear().client.rawRequest<Res, { cycles: string[]; after?: string }>(CYCLE_ISSUES_QUERY, { cycles: active.map((n) => n.activeCycle!.id), after });
    rows.push(...res.data!.issues.nodes);
    if (!res.data!.issues.pageInfo.hasNextPage || !res.data!.issues.pageInfo.endCursor) break;
    after = res.data!.issues.pageInfo.endCursor;
  }
  return {
    cycles: active.map((n) => ({ team: n.key, number: n.activeCycle!.number, name: n.activeCycle!.name, endsAt: n.activeCycle!.endsAt })),
    issues: cycleTops(rows, (r) => r.parent?.id).map((n) => toIssue(n, n.parent?.project?.name ?? null)),
  };
}

// Its own query, not the shared fetch: a team's whole backlog can pass that fetch's 250 cap.
const BACKLOG_QUERY = /* GraphQL */ `
  query AltoBacklog($filter: IssueFilter!, $after: String) {
    issues(first: 100, after: $after, orderBy: updatedAt, filter: $filter) {
      nodes {
        ...AltoIssueFields
        assignee { isMe name }
        children { nodes { ...AltoIssueFields subIssueSortOrder assignee { isMe name } } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
  ${ISSUE_FIELDS}
`;

/** Pages per source; 100 issues each. */
const BACKLOG_MAX_PAGES = 10;

/** Top-level Backlog-status issues in each source, filtered by scope. Each source pages on its own. */
export async function fetchBacklog(scope: BacklogScope, sources: IssueSource[]): Promise<Issue[]> {
  if (viaMcp()) return mcp.fetchBacklog(scope, sources);
  const assignee = scope === "mine" ? { assignee: { isMe: { eq: true } } } : scope === "unassigned" ? { assignee: { null: true } } : {};
  type Raw = { issues: { nodes: RawIssue[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
  const one = async (s: IssueSource) => {
    const filter = {
      team: { key: { eq: s.team } },
      ...(s.project && { project: { name: { eq: s.project } } }),
      state: { type: { eq: "backlog" } },
      parent: { null: true },
      ...assignee,
    };
    const out: RawIssue[] = [];
    let after: string | null = null;
    for (let page = 0; page < BACKLOG_MAX_PAGES; page++) {
      const res: { data?: Raw } = await linear().client.rawRequest<Raw, { filter: object; after: string | null }>(BACKLOG_QUERY, { filter, after });
      out.push(...res.data!.issues.nodes);
      if (!res.data!.issues.pageInfo.hasNextPage) break;
      after = res.data!.issues.pageInfo.endCursor;
    }
    return out;
  };
  const nodes = (await Promise.all(sources.map(one))).flat();
  return [...new Map(nodes.map((n) => [n.id, toIssue(n)])).values()];
}

/** Assigns the issue to me, before launching one that isn't mine. */
export async function assignToMe(issue: Issue) {
  if (viaMcp()) return mcp.assignToMe(issue);
  await linear().updateIssue(issue.id, { assigneeId: (await teamMeta()).viewerId });
}

/** One issue by ID, any state or assignee, without sub-issues (`alto launch`, `alto resume`). */
export async function fetchIssue(identifier: string): Promise<Issue> {
  if (viaMcp()) return mcp.fetchIssue(identifier);
  type Raw = { issue: RawIssue & { parent: { project: { name: string } | null } | null } };
  const res = await linear().client.rawRequest<Raw, { id: string }>(
    /* GraphQL */ `query AltoIssue($id: String!) { issue(id: $id) { ...AltoIssueFields assignee { isMe } parent { project { name } } } } ${ISSUE_FIELDS}`,
    { id: identifier },
  );
  const n = res.data!.issue;
  return toIssue(n, n.parent?.project?.name ?? null);
}

const issuesById = new Map<string, Issue>();

/**
 * Issues by ID, any state or assignee, for placing past work on its issue's project. Found ones are kept for the
 * session (a stale title or project is fine there); IDs that fail to load are left out and tried again next time.
 */
export async function fetchIssuesById(identifiers: string[]): Promise<Issue[]> {
  const get = async (id: string) => {
    if (!issuesById.has(id)) {
      const issue = await fetchIssue(id).catch(() => null);
      if (issue) issuesById.set(id, issue);
    }
    return issuesById.get(id);
  };
  return (await Promise.all([...new Set(identifiers)].map(get))).filter((i) => !!i);
}

/**
 * Linear's review page for a GitHub PR, or undefined if Linear hasn't synced it. `pullRequests` works but is left out of
 * Linear's published schema, so callers should fall back to the GitHub URL on any error.
 */
export async function linearReviewUrl(prUrl: string): Promise<string | undefined> {
  if (viaMcp()) return mcp.linearReviewUrl(prUrl);
  const number = Number(prUrl.match(/\/pull\/(\d+)/)?.[1]);
  if (!number) return undefined;
  // Number alone matches PR #n in every repo; the GitHub URL picks the right one.
  const res = await linear().client.rawRequest<{ pullRequests: { nodes: { url: string; appUrl: string }[] } }, { number: number }>(
    /* GraphQL */ `query AltoReview($number: Float!) { pullRequests(first: 50, filter: { number: { eq: $number } }) { nodes { url appUrl } } }`,
    { number },
  );
  return res.data?.pullRequests.nodes.find((p) => p.url === prUrl)?.appUrl;
}

/** Issues I completed since `since`, newest first. */
export async function fetchDoneSince(since: Date): Promise<Issue[]> {
  if (viaMcp()) return mcp.fetchDoneSince(since);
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
  if (viaMcp()) return mcp.fetchIssueActivity(start, end);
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

export type IssueComment = { author: string; body: string; createdAt: string };
export type IssueDetail = { description: string; comments: IssueComment[] };

/** The issue's description and comments (oldest first), for the launch prompt. */
export async function fetchIssueDetail(identifier: string): Promise<IssueDetail> {
  if (viaMcp()) return mcp.fetchIssueDetail(identifier);
  type Raw = { issue: { description: string | null; comments: { nodes: { body: string; createdAt: string; user: { name: string } | null }[] } } };
  const res = await linear().client.rawRequest<Raw, { id: string }>(
    /* GraphQL */ `query AltoIssueDetail($id: String!) {
      issue(id: $id) { description comments(first: 100) { nodes { body createdAt user { name } } } }
    }`,
    { id: identifier },
  );
  const issue = res.data!.issue;
  return {
    description: issue.description ?? "",
    comments: issue.comments.nodes
      .map((c) => ({ author: c.user?.name ?? "Unknown", body: c.body, createdAt: c.createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  };
}

/** Moves the issue to its team's first "started" state (In Progress). No-op if already started. */
export async function markInProgress(issue: Issue) {
  if (viaMcp()) return mcp.markInProgress(issue);
  if (issue.state.type === "started") return;
  const team = await linear().team(issue.team);
  const states = await team.states({ filter: { type: { eq: "started" } } });
  const target = [...states.nodes].sort((a, b) => a.position - b.position)[0];
  if (target) await linear().updateIssue(issue.id, { stateId: target.id });
}

/** Moves the issue to its team's first "completed" state (Done), for work landed without a PR to do it. */
export async function markDone(issue: Issue) {
  if (viaMcp()) return mcp.markDone(issue);
  if (issue.state.type === "completed") return;
  const team = await linear().team(issue.team);
  const states = await team.states({ filter: { type: { eq: "completed" } } });
  const target = [...states.nodes].sort((a, b) => a.position - b.position)[0];
  if (!target) throw new Error(`${issue.team} has no Done status`);
  await linear().updateIssue(issue.id, { stateId: target.id });
}

/** `teams` holds team keys. */
export type Project = { id: string; name: string; teams: string[] };

/** The team's projects first, then everyone else's. */
export const sortProjects = (projects: Project[], team: string) =>
  [...projects].sort((a, b) => Number(b.teams.includes(team)) - Number(a.teams.includes(team)) || a.name.localeCompare(b.name));

/** Every project that isn't completed or canceled, the given team's first. */
export async function fetchProjects(team: string): Promise<Project[]> {
  if (viaMcp()) return sortProjects(await mcp.fetchProjects(), team);
  type Raw = { projects: { nodes: { id: string; name: string; teams: { nodes: { key: string }[] } }[] } };
  const res = await linear().client.rawRequest<Raw, Record<string, never>>(
    /* GraphQL */ `query AltoProjects {
      projects(first: 100, filter: { status: { type: { nin: ["completed", "canceled"] } } }) { nodes { id name teams(first: 10) { nodes { key } } } }
    }`,
  );
  return sortProjects(res.data!.projects.nodes.map((p) => ({ id: p.id, name: p.name, teams: p.teams.nodes.map((t) => t.key) })), team);
}

/**
 * Moves the issue to a project; null removes it from its project. If Linear rejects a project outside the issue's
 * team, the team is added to the project and the move retried.
 */
export async function setIssueProject(issue: Issue, project: Project | null) {
  if (viaMcp()) return mcp.setIssueProject(issue, project);
  const move = () => linear().updateIssue(issue.id, { projectId: project?.id ?? null });
  if (!project || project.teams.includes(issue.team)) return void (await move());
  await move().catch(async (e) => {
    const [p, team] = await Promise.all([linear().project(project.id), linear().team(issue.team)]);
    const teamIds = (await p.teams()).nodes.map((t) => t.id);
    await linear().updateProject(project.id, { teamIds: [...teamIds, team.id] }).catch(() => Promise.reject(e));
    await move();
  });
}

export type IssueState = { id: string; name: string; type: string };

/** Workflow order: Backlog → Todo → In Progress → Done → Canceled. */
const STATE_ORDER = ["triage", "backlog", "unstarted", "started", "completed", "canceled"];
export const sortStates = <S extends { type: string }>(states: S[]) =>
  states.filter((s) => STATE_ORDER.includes(s.type)).sort((a, b) => STATE_ORDER.indexOf(a.type) - STATE_ORDER.indexOf(b.type));

/** The team's statuses in workflow order. Duplicate is left out: it needs an issue to point at. */
export async function fetchTeamStates(team: string): Promise<IssueState[]> {
  if (viaMcp()) return mcp.fetchTeamStates(team);
  type Raw = { team: { states: { nodes: (IssueState & { position: number })[] } } };
  const res = await linear().client.rawRequest<Raw, { team: string }>(
    /* GraphQL */ `query AltoStates($team: String!) { team(id: $team) { states { nodes { id name type position } } } }`,
    { team },
  );
  return sortStates([...res.data!.team.states.nodes].sort((a, b) => a.position - b.position));
}

export async function setIssueState(issue: Issue, state: IssueState) {
  if (viaMcp()) return mcp.setIssueState(issue, state);
  await linear().updateIssue(issue.id, { stateId: state.id });
}

/** Current state type (e.g. "completed") for each identifier. Unknown IDs are left out. */
export async function fetchStateTypes(identifiers: string[]): Promise<Map<string, string>> {
  if (viaMcp()) return mcp.fetchStateTypes(identifiers);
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

/** IDs of open issues and their unfinished sub-issues. The fetch lists every child of an open parent, done ones too. */
export const openIds = (issues: Issue[]) =>
  new Set(issues.flatMap((i) => [i.identifier, ...i.children.filter((c) => !isFinished(c.state.type)).map((c) => c.identifier)]));

export type IssueCandidate = { identifier: string; title: string; url: string; team: string; project: string | null };

/** Open issues matching the text, for the capture duplicate check. */
export async function searchOpenIssues(term: string): Promise<IssueCandidate[]> {
  if (viaMcp()) return mcp.searchOpenIssues(term);
  type Raw = { identifier: string; title: string; url: string; team: { key: string }; project: { name: string } | null };
  const res = await linear().client.rawRequest<{ searchIssues: { nodes: Raw[] } }, { term: string }>(
    /* GraphQL */ `query AltoSearch($term: String!) {
      searchIssues(term: $term, first: 8, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
        nodes { identifier title url team { key } project { name } }
      }
    }`,
    { term },
  );
  return res.data!.searchIssues.nodes.map((n) => ({ identifier: n.identifier, title: n.title, url: n.url, team: n.team.key, project: n.project?.name ?? null }));
}

/** Linear's UUID for an issue identifier ("SIDE-12"), or undefined if there's no such issue. */
export async function issueUuid(identifier: string): Promise<string | undefined> {
  if (viaMcp()) return mcp.issueUuid(identifier);
  return linear()
    .issue(identifier)
    .then((i) => i.id, () => undefined);
}

export type IssueDraft = { team: string; project?: string | null; title: string; description?: string; label?: string | null; backlog?: boolean; parentId?: string };
/** `dropped`: the draft's project or label, when the team has none by that name and the issue was filed without it. */
export type CreatedIssue = { id: string; uuid: string; title: string; url?: string; dropped: ("project" | "label")[] };

type Meta = {
  viewerId: string;
  teams: { id: string; key: string; states: { id: string; type: string; position: number }[]; labels: { id: string; name: string }[]; projects: { id: string; name: string }[] }[];
};
let meta: Promise<Meta> | undefined;
/** Viewer, teams and their states/labels/projects, fetched once per run. */
function teamMeta(): Promise<Meta> {
  type Raw = {
    viewer: { id: string };
    teams: { nodes: { id: string; key: string; states: { nodes: Meta["teams"][0]["states"] }; labels: { nodes: Meta["teams"][0]["labels"] }; projects: { nodes: Meta["teams"][0]["projects"] } }[] };
  };
  meta ??= linear()
    .client.rawRequest<Raw, Record<string, never>>(
      /* GraphQL */ `query AltoMeta { viewer { id } teams { nodes { id key states { nodes { id type position } } labels { nodes { id name } } projects { nodes { id name } } } } }`,
    )
    .then((r) => ({
      viewerId: r.data!.viewer.id,
      teams: r.data!.teams.nodes.map((t) => ({ id: t.id, key: t.key, states: t.states.nodes, labels: t.labels.nodes, projects: t.projects.nodes })),
    }))
    .catch((e) => {
      meta = undefined;
      throw e;
    });
  return meta;
}

/** Creates an issue assigned to me, in Todo (or Backlog). Unknown project/label names are dropped. */
export async function createIssue(d: IssueDraft): Promise<CreatedIssue> {
  if (viaMcp()) return mcp.createIssue(d);
  const m = await teamMeta();
  const team = m.teams.find((t) => t.key === d.team);
  if (!team) throw new Error(`Couldn't create issue: unknown team ${d.team}`);
  const state = team.states.filter((s) => s.type === (d.backlog ? "backlog" : "unstarted")).sort((a, b) => a.position - b.position)[0];
  const projectId = team.projects.find((p) => p.name === d.project)?.id;
  const labelIds = d.label ? team.labels.filter((l) => l.name === d.label).map((l) => l.id) : undefined;
  const res = await linear().createIssue({
    teamId: team.id,
    title: d.title,
    description: d.description || undefined,
    projectId,
    labelIds,
    assigneeId: m.viewerId,
    stateId: state?.id,
    parentId: d.parentId,
  });
  const issue = await res.issue;
  if (!issue) throw new Error("Couldn't create issue: Linear returned no issue");
  const dropped: CreatedIssue["dropped"] = [...(d.project && !projectId ? (["project"] as const) : []), ...(d.label && !labelIds?.length ? (["label"] as const) : [])];
  return { id: issue.identifier, uuid: issue.id, title: issue.title, url: issue.url, dropped };
}

export async function editIssue(identifier: string, changes: { title?: string; description?: string }) {
  if (viaMcp()) return mcp.editIssue(identifier, changes);
  const id = await issueUuid(identifier);
  if (!id) throw new Error(`Couldn't find ${identifier}`);
  await linear().updateIssue(id, changes);
}

export async function commentOnIssue(identifier: string, body: string) {
  if (viaMcp()) return mcp.commentOnIssue(identifier, body);
  const issueId = await issueUuid(identifier);
  if (!issueId) throw new Error(`Couldn't find ${identifier}`);
  await linear().createComment({ issueId, body });
}

/** A team's project by name, ignoring case, whatever its status; undefined when there's none. */
export async function findProject(team: string, name: string): Promise<{ name: string; description?: string } | undefined> {
  if (viaMcp()) return mcp.findProject(team, name);
  type Raw = { projects: { nodes: { name: string; description: string | null }[] } };
  const res = await linear().client.rawRequest<Raw, { name: string; team: string }>(
    /* GraphQL */ `query AltoFindProject($name: String!, $team: String!) {
      projects(first: 1, filter: { name: { eqIgnoreCase: $name }, accessibleTeams: { some: { key: { eq: $team } } } }) { nodes { name description } }
    }`,
    { name, team },
  );
  const p = res.data!.projects.nodes[0];
  return p && { name: p.name, description: p.description?.trim() || undefined };
}

export type ProjectDetail = {
  name: string;
  url: string;
  status: string | null;
  teams: string[];
  /** The one-line summary */
  description: string;
  /** The long details, as Markdown */
  content: string;
  /** Open issues, anyone's, newest change first; at most 100 */
  issues: { id: string; title: string; state: string; assignee: string | null }[];
};

/** Projects with this name (ignoring case, any status), in one team or all: `alto project`. Usually one; teams can share a name. */
export async function fetchProjectDetail(name: string, team?: string): Promise<ProjectDetail[]> {
  if (viaMcp()) return mcp.fetchProjectDetail(name, team);
  type Raw = {
    projects: { nodes: {
      name: string; url: string; status: { name: string } | null; description: string | null; content: string | null; teams: { nodes: { key: string }[] };
      issues: { nodes: { identifier: string; title: string; state: { name: string }; assignee: { displayName: string } | null }[] };
    }[] };
  };
  const res = await linear().client.rawRequest<Raw, { filter: object }>(
    /* GraphQL */ `query AltoProjectDetail($filter: ProjectFilter!) {
      projects(first: 5, filter: $filter) { nodes {
        name url status { name } description content teams(first: 10) { nodes { key } }
        issues(first: 100, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) { nodes { identifier title state { name } assignee { displayName } } }
      } }
    }`,
    { filter: { name: { eqIgnoreCase: name }, ...(team && { accessibleTeams: { some: { key: { eq: team } } } }) } },
  );
  return res.data!.projects.nodes.map((p) => ({
    name: p.name,
    url: p.url,
    status: p.status?.name ?? null,
    teams: p.teams.nodes.map((t) => t.key),
    description: p.description?.trim() ?? "",
    content: p.content?.trim() ?? "",
    issues: p.issues.nodes.map((i) => ({ id: i.identifier, title: i.title, state: i.state.name, assignee: i.assignee?.displayName ?? null })),
  }));
}

/** Creates a project in one team (`alto init`, SIDE-321); returns its name as Linear saved it. */
export async function createProject(team: { key: string; name: string }, name: string): Promise<string> {
  if (viaMcp()) return mcp.createProject(team, name);
  const t = (await teamMeta()).teams.find((x) => x.key === team.key);
  if (!t) throw new Error(`Couldn't create project: unknown team ${team.key}`);
  const res = await linear().createProject({ name, teamIds: [t.id] });
  const p = await res.project;
  // teamMeta is cached for the run: a capture filed into the new project right after needs to see it.
  if (p) t.projects.push({ id: p.id, name: p.name });
  return p?.name ?? name;
}

/** Uploads a local file to Linear's storage; returns its asset URL for Markdown. */
export async function uploadFile(name: string, contentType: string, body: Buffer): Promise<string> {
  if (viaMcp()) return mcp.uploadFile(name, contentType, body);
  type Raw = { fileUpload: { uploadFile: { uploadUrl: string; assetUrl: string; headers: { key: string; value: string }[] } | null } };
  const r = await linear().client.rawRequest<Raw, { contentType: string; filename: string; size: number }>(
    /* GraphQL */ `mutation AltoUpload($contentType: String!, $filename: String!, $size: Int!) {
      fileUpload(contentType: $contentType, filename: $filename, size: $size) { uploadFile { uploadUrl assetUrl headers { key value } } }
    }`,
    { contentType, filename: name, size: body.length },
  );
  const u = r.data?.fileUpload.uploadFile;
  if (!u) throw new Error(`Couldn't upload ${name}`);
  const headers = { "Content-Type": contentType, "Cache-Control": "public, max-age=31536000", ...Object.fromEntries(u.headers.map((h) => [h.key, h.value])) };
  const res = await fetch(u.uploadUrl, { method: "PUT", headers, body: new Uint8Array(body) });
  if (!res.ok) throw new Error(`Couldn't upload ${name}: ${res.status}`);
  return u.assetUrl;
}
