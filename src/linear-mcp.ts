// Linear through its MCP server, for workspaces that block personal API keys.
// alto signs in like any MCP client (OAuth with dynamic client registration), so nothing is set up in Linear.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { execa, execaSync } from "execa";
import { CONFIG_PATH, otherHome } from "./config.ts";
import { openUrl } from "./open.ts";
import { forwardFromClient } from "./rex.ts";
import type { SetupData } from "./init.ts";
import { sortStates, type BacklogScope, type CycleData, type IssueCandidate, type IssueSource, type IssueDetail, type CreatedIssue, type IssueDraft, type IssueEvent, type Issue, type IssueState, type Project, type ProjectDetail } from "./linear.ts";

const SERVER = new URL("https://mcp.linear.app/mcp");
const PORT = 47115;
const REDIRECT = `http://localhost:${PORT}/callback`;
// Under a throwaway HOME the Keychain is still the account's, so the login gets its own item.
const KEYCHAIN = ["-a", otherHome ? `alto:${otherHome}` : "alto", "-s", "alto-linear-mcp"];

// Off macOS there's no Keychain; the login sits beside the API key's .env, owner-only like it.
const LOGIN_FILE = join(dirname(CONFIG_PATH), "linear-mcp.json");
const keychain = process.platform === "darwin";

// ── Credentials (macOS Keychain, or LOGIN_FILE elsewhere) ────────────────────

type Stored = { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier?: string };

let stored: Stored | undefined;
function load(): Stored {
  if (stored) return stored;
  if (!keychain) {
    try {
      stored = existsSync(LOGIN_FILE) ? (JSON.parse(readFileSync(LOGIN_FILE, "utf8")) as Stored) : {};
    } catch {
      stored = {};
    }
    return stored;
  }
  const { stdout, exitCode } = execaSync("security", ["find-generic-password", ...KEYCHAIN, "-w"], { reject: false });
  try {
    stored = exitCode === 0 ? (JSON.parse(Buffer.from(stdout.trim(), "base64").toString()) as Stored) : {};
  } catch {
    stored = {};
  }
  return stored;
}

function save(patch: Partial<Stored>) {
  stored = { ...load(), ...patch };
  if (!keychain) {
    mkdirSync(dirname(LOGIN_FILE), { recursive: true });
    writeFileSync(LOGIN_FILE, JSON.stringify(stored), { mode: 0o600 });
    chmodSync(LOGIN_FILE, 0o600);
    return;
  }
  // Base64 keeps quoting simple; `security -i` reads the command from stdin so the tokens never show in `ps`.
  const blob = Buffer.from(JSON.stringify(stored)).toString("base64");
  execaSync("security", ["-i"], { input: `add-generic-password -U ${KEYCHAIN.join(" ")} -w ${blob}\n` });
}

export function hasLogin() {
  return !!load().tokens;
}

export async function logout() {
  stored = {};
  if (!keychain) return rmSync(LOGIN_FILE, { force: true });
  await execa("security", ["delete-generic-password", ...KEYCHAIN], { reject: false });
}

class Provider implements OAuthClientProvider {
  private expectedState = randomBytes(16).toString("hex");
  /** Set by `alto login`; elsewhere a needed browser sign-in is an error. */
  constructor(private onAuthorize?: (url: URL) => void) {}

  get redirectUrl() {
    return REDIRECT;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "alto",
      redirect_uris: [REDIRECT],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  state() {
    return this.expectedState;
  }
  checkState(state: string | null) {
    return state === this.expectedState;
  }
  clientInformation() {
    const client = load().client;
    // A client registered for an older callback port would have its redirect refused, so `alto login` registers again.
    // Only there: elsewhere the SDK would register over it and refresh the old client's token with the new one.
    if (!this.onAuthorize) return client;
    const uris = (client as { redirect_uris?: string[] } | undefined)?.redirect_uris;
    return uris && !uris.includes(REDIRECT) ? undefined : client;
  }
  saveClientInformation(client: OAuthClientInformationMixed) {
    save({ client });
  }
  tokens() {
    return load().tokens;
  }
  saveTokens(tokens: OAuthTokens) {
    save({ tokens });
  }
  saveCodeVerifier(verifier: string) {
    save({ verifier });
  }
  codeVerifier() {
    const v = load().verifier;
    if (!v) throw new Error("No PKCE verifier saved");
    return v;
  }
  redirectToAuthorization(url: URL) {
    if (!this.onAuthorize) throw new Error("Linear sign-in expired. Run `alto login`");
    this.onAuthorize(url);
  }
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier") {
    if (scope === "all") save({ client: undefined, tokens: undefined, verifier: undefined });
    else if (scope === "client") save({ client: undefined });
    else if (scope === "tokens") save({ tokens: undefined });
    else save({ verifier: undefined });
  }
}

/**
 * `alto login`: browser sign-in, then one call to confirm it works. `readLine` reads the redirect's URL as the person
 * pastes it, for when their browser is on another computer and can't reach the callback.
 */
export async function login(say: (line: string) => void = console.log, readLine?: () => Promise<string>) {
  let resolveCode!: (code: string) => void;
  let rejectCode!: (e: Error) => void;
  const code = new Promise<string>((res, rej) => ((resolveCode = res), (rejectCode = rej)));
  const provider = new Provider((url) => {
    say(`Opening Linear to sign in. If nothing opens, visit:\n${url}\n`);
    void openUrl(url.toString());
    // On macOS the browser is on this computer, so the redirect reaches alto.
    if (readLine && process.platform !== "darwin" && !stopForward) {
      say(`If the page after signing in can't connect to localhost, paste its URL here:`);
      void readPasted(readLine);
    }
  });

  const callback = (url: URL) => {
    const got = url.searchParams.get("code");
    const ok = !!got && provider.checkState(url.searchParams.get("state"));
    if (ok) resolveCode(got);
    else rejectCode(new Error(url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "Sign-in failed: bad callback"));
    return ok;
  };
  const readPasted = async (readLine: () => Promise<string>) => {
    for (;;) {
      const line = (await readLine()).trim();
      const url = URL.canParse(line) ? new URL(line) : undefined;
      if (url?.searchParams.has("code") || url?.searchParams.has("error")) return void callback(url);
      say("That isn't the page's URL: it starts with http://localhost and has ?code= in it. Paste it again:");
    }
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", REDIRECT);
    if (url.pathname !== "/callback") return void res.writeHead(404).end();
    const ok = callback(url);
    res.writeHead(ok ? 200 : 400, { "content-type": "text/plain" }).end(ok ? "alto is connected to Linear. You can close this tab." : "Sign-in failed. Check the terminal.");
  });
  await new Promise<void>((res, rej) => server.once("error", rej).listen(PORT, "127.0.0.1", res));
  if (process.platform !== "darwin") say("Starting sign-in…");
  const stopForward = process.platform === "darwin" ? undefined : await forwardFromClient(PORT).catch(() => undefined);

  try {
    const first = new StreamableHTTPClientTransport(SERVER, { authProvider: provider });
    try {
      await new Client({ name: "alto", version: "0.1.0" }).connect(first);
    } catch (e) {
      if (!(e instanceof UnauthorizedError)) throw e;
      await first.finishAuth(await code);
    }
    client = undefined;
    const { issues } = await call<{ issues: unknown[] }>("list_issues", { assignee: "me", limit: 1 });
    say(`Connected to Linear${issues.length ? "" : " (no issues assigned to you yet)"}.`);
  } finally {
    stopForward?.();
    server.close();
  }
}

// ── Calls ────────────────────────────────────────────────────────────────────

let client: Promise<Client> | undefined;
function connect(): Promise<Client> {
  if (!hasLogin()) return Promise.reject(new Error("Connect Linear: run `alto login`, or add LINEAR_API_KEY=… to ~/.config/alto/.env"));
  client ??= (async () => {
    const c = new Client({ name: "alto", version: "0.1.0" });
    await c.connect(new StreamableHTTPClientTransport(SERVER, { authProvider: new Provider() }));
    return c;
  })().catch((e) => {
    client = undefined;
    throw e;
  });
  return client;
}

/** Linear's MCP tools reply with one JSON text block. */
async function call<T>(tool: string, args: Record<string, unknown>): Promise<T> {
  const c = await connect();
  const res = await c.callTool({ name: tool, arguments: args }).catch((e: Error) => {
    client = undefined; // a dropped session reconnects on the next call
    throw e;
  });
  const text = (res.content as { type: string; text?: string }[]).find((b) => b.type === "text")?.text ?? "";
  if (res.isError) throw new Error(`Linear: ${text.split("\n")[0]}`);
  return JSON.parse(text) as T;
}

type Raw = {
  id: string; uuid: string; title: string; url: string; gitBranchName: string;
  createdAt: string; updatedAt: string; completedAt: string | null; canceledAt: string | null;
  priority: { value: number } | null; status: string; statusType: string;
  project: string | null; labels: string[]; parentId: string | null;
  /** Only requested by the Backlog and cycle fetches. */
  assignee?: string | null; assigneeId?: string | null;
};
const FIELDS = ["id", "uuid", "title", "url", "gitBranchName", "createdAt", "updatedAt", "completedAt", "canceledAt", "priority", "status", "statusType", "project", "labels", "parentId"];

/** All pages of a `list_issues` query, capped so a runaway filter can't loop forever. */
async function listAll(args: Record<string, unknown>, maxPages = 4, fields = FIELDS): Promise<Raw[]> {
  const out: Raw[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const res = await call<{ issues: Raw[]; hasNextPage: boolean; cursor?: string }>("list_issues", { ...args, fields, limit: 250, ...(cursor && { cursor }) });
    out.push(...res.issues);
    if (!res.hasNextPage || !res.cursor) break;
    cursor = res.cursor;
  }
  return out;
}

/** The MCP gives team names; alto keys on the team key, which is the identifier's prefix. */
const teamKey = (identifier: string) => identifier.split("-")[0]!;
const isClosed = (r: Raw) => r.statusType === "completed" || r.statusType === "canceled";

/** `viewerId`: set when the rows carry assignees (Backlog), to tell mine from others'. */
function toIssue(r: Raw, children: Raw[] = [], parentProject: string | null = null, viewerId?: string): Issue {
  const project = r.project ?? parentProject;
  const kids = children.map((c) => toIssue(c, [], project, viewerId));
  return {
    id: r.uuid,
    identifier: r.id,
    title: r.title,
    url: r.url,
    branchName: r.gitBranchName,
    updatedAt: r.updatedAt,
    completedAt: r.completedAt,
    priority: r.priority?.value ?? 0,
    // Not exposed by the MCP: ties within a priority keep update order instead of Linear's manual order.
    prioritySortOrder: 0,
    state: { name: r.status, type: r.statusType },
    team: teamKey(r.id),
    project,
    labels: r.labels ?? [],
    subIssues: { total: kids.length, done: children.filter(isClosed).length },
    // PR attachments aren't in list_issues.
    prs: 0,
    prUrls: [],
    children: kids,
    // Without a viewer, everything list_issues returned was filtered to me.
    mine: viewerId === undefined || r.assigneeId === viewerId,
    ...(viewerId !== undefined && { assignee: r.assignee ?? null }),
  };
}

/** Parent issues' projects, for sub-issues (which usually have none). Cached: a parent rarely changes project. */
const parentProjects = new Map<string, string | null>();
async function withParentProjects(rows: Raw[]): Promise<Map<string, string | null>> {
  const missing = [...new Set(rows.filter((r) => !r.project && r.parentId).map((r) => r.parentId!))].filter((id) => !parentProjects.has(id));
  await Promise.all(
    missing.map((id) =>
      call<{ project: string | null }>("get_issue", { id, fields: ["project"] }).then(
        (p) => parentProjects.set(id, p.project),
        () => parentProjects.set(id, null),
      ),
    ),
  );
  return parentProjects;
}

export async function fetchIssues(): Promise<Issue[]> {
  // One state per call. Recently closed issues fill in sub-issue progress (older closed ones aren't counted).
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const groups = await Promise.all([
    ...["started", "unstarted", "backlog"].map((state) => listAll({ assignee: "me", state })),
    ...["completed", "canceled"].map((state) => listAll({ assignee: "me", state, updatedAt: since }, 1)),
  ]);
  const open = groups.slice(0, 3).flat();
  const all = groups.flat();
  const tops = open.filter((r) => !r.parentId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // Sub-issues assigned to someone else aren't listed; the MCP has no "children of" for a batch of parents.
  return tops.map((t) => toIssue(t, all.filter((r) => r.parentId === t.uuid || r.parentId === t.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))));
}

let viewer: Promise<string> | undefined;
const viewerId = () =>
  (viewer ??= call<{ id: string }>("get_user", { query: "me" }).then(
    (u) => u.id,
    (e) => ((viewer = undefined), Promise.reject(e)),
  ));

const CYCLE_FIELDS = [...FIELDS, "assignee", "assigneeId"];
type RawCycle = { id: string; number: number; name?: string | null; endsAt: string };

/** The team's current cycle, or undefined when it has none (cycles off, or between cycles). */
async function currentCycle(team: string): Promise<RawCycle | undefined> {
  const r = await call<RawCycle[] | { cycles?: RawCycle[] }>("list_cycles", { teamId: team, type: "current" });
  return (Array.isArray(r) ? r : (r.cycles ?? []))[0];
}

/** Same shape as the API path. Sub-issues come from the cycle only: the MCP has no "children of" for a batch of parents. */
export async function fetchCycle(teams: string[]): Promise<CycleData> {
  const found = await Promise.all(teams.map((team) => currentCycle(team).then((c) => c && { team, c })));
  const active = found.filter((f) => !!f);
  if (!active.length) return { cycles: [], issues: [] };
  const [me, groups] = await Promise.all([
    viewerId(),
    Promise.all(active.flatMap(({ team, c }) => ["started", "unstarted", "backlog"].map((state) => listAll({ team, cycle: c.id, state }, 4, CYCLE_FIELDS)))),
  ]);
  const rows = groups.flat();
  const parents = await withParentProjects(rows);
  const byParent = (t: Raw) => rows.filter((r) => r.parentId === t.uuid || r.parentId === t.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  // parentId may be the parent's identifier or UUID; a sub-issue whose parent is in the cycle shows under it.
  const inCycle = new Set(rows.flatMap((r) => [r.id, r.uuid]));
  const tops = rows.filter((r) => !r.parentId || !inCycle.has(r.parentId));
  return {
    cycles: active.map(({ team, c }) => ({ team, number: c.number, name: c.name ?? null, endsAt: c.endsAt })),
    issues: tops
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((t) => toIssue(t, byParent(t), t.parentId ? (parents.get(t.parentId) ?? null) : null, me)),
  };
}

/**
 * Backlog-status issues in each source, filtered by scope. Sub-issues are only the ones in the backlog too: the MCP
 * has no "children of" for a batch of parents.
 */
export async function fetchBacklog(scope: BacklogScope, sources: IssueSource[]): Promise<Issue[]> {
  const assignee = scope === "mine" ? { assignee: "me" } : scope === "unassigned" ? { assignee: "null" } : {};
  const [me, ...groups] = await Promise.all([
    viewerId(),
    ...sources.map((s) => listAll({ team: s.team, ...(s.project && { project: s.project }), state: "backlog", ...assignee }, 4, [...FIELDS, "assignee", "assigneeId"])),
  ]);
  const rows = [...new Map((groups as Raw[][]).flat().map((r) => [r.uuid, r])).values()];
  const tops = rows.filter((r) => !r.parentId);
  return tops.map((t) =>
    toIssue(t, rows.filter((r) => r.parentId === t.uuid || r.parentId === t.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)), null, me as string),
  );
}

export async function assignToMe(issue: Issue) {
  await call("save_issue", { id: issue.identifier, assignee: "me" });
}

/** One issue by ID, any state or assignee, without sub-issues. */
export async function fetchIssue(identifier: string): Promise<Issue> {
  const r = await call<Raw>("get_issue", { id: identifier, fields: FIELDS });
  const parents = await withParentProjects([r]);
  return toIssue(r, [], r.parentId ? (parents.get(r.parentId) ?? null) : null);
}

export async function fetchDoneSince(since: Date): Promise<Issue[]> {
  const rows = await listAll({ assignee: "me", completedAt: since.toISOString() });
  const parents = await withParentProjects(rows);
  return rows.map((r) => toIssue(r, [], r.parentId ? (parents.get(r.parentId) ?? null) : null));
}

export async function fetchIssueActivity(start: Date, end: Date): Promise<IssueEvent[]> {
  const [created, completed, canceled] = await Promise.all([
    listAll({ creator: "me", createdAt: start.toISOString() }),
    listAll({ assignee: "me", completedAt: start.toISOString() }),
    // No canceledAt filter; anything canceled since `start` was also updated since then.
    listAll({ assignee: "me", state: "canceled", updatedAt: start.toISOString() }),
  ]);
  const parents = await withParentProjects([...created, ...completed, ...canceled]);
  const inRange = (iso: string | null) => !!iso && new Date(iso) >= start && new Date(iso) < end;
  const base = (r: Raw) => ({ identifier: r.id, title: r.title, team: teamKey(r.id), project: r.project ?? (r.parentId ? (parents.get(r.parentId) ?? null) : null) });
  return [
    ...created.filter((r) => inRange(r.createdAt)).map((r): IssueEvent => ({ ...base(r), at: r.createdAt, event: "created" })),
    ...completed.filter((r) => inRange(r.completedAt)).map((r): IssueEvent => ({ ...base(r), at: r.completedAt!, event: "completed" })),
    ...canceled.filter((r) => inRange(r.canceledAt)).map((r): IssueEvent => ({ ...base(r), at: r.canceledAt!, event: "canceled" })),
  ];
}

export async function markInProgress(issue: Issue) {
  if (issue.state.type === "started") return;
  await call("save_issue", { id: issue.identifier, state: "started" });
}

export async function markDone(issue: Issue) {
  if (issue.state.type === "completed") return;
  await call("save_issue", { id: issue.identifier, state: "completed" });
}

/** Projects that aren't completed or canceled. `id` is the project identifier (P-DEMO-9), which save_issue accepts. */
export async function fetchProjects(): Promise<Project[]> {
  type Raw = { id: string; name: string; status: { type: string } | null; teams: { key: string }[] };
  const out: Raw[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const res = await call<{ projects: Raw[]; hasNextPage: boolean; cursor?: string }>("list_projects", { limit: 50, fields: ["name", "status", "teams"], ...(cursor && { cursor }) });
    out.push(...res.projects);
    if (!res.hasNextPage || !res.cursor) break;
    cursor = res.cursor;
  }
  return out
    .filter((p) => p.status?.type !== "completed" && p.status?.type !== "canceled")
    .map((p) => ({ id: p.id, name: p.name, teams: p.teams.map((t) => t.key) }));
}

/** Same fallback as the API path: if Linear rejects a project outside the issue's team, add the team and retry. */
export async function setIssueProject(issue: Issue, project: Project | null) {
  const move = () => call("save_issue", { id: issue.identifier, project: project?.id ?? null });
  if (!project || project.teams.includes(issue.team)) return void (await move());
  await move().catch(async (e) => {
    await call("save_project", { id: project.id, addTeams: [issue.team] }).catch(() => Promise.reject(e));
    await move();
  });
}

/** list_issue_statuses has no position, so statuses of one type keep the MCP's order. */
export async function fetchTeamStates(team: string): Promise<IssueState[]> {
  return sortStates(await call<IssueState[]>("list_issue_statuses", { team }));
}

export async function setIssueState(issue: Issue, state: IssueState) {
  await call("save_issue", { id: issue.identifier, state: state.id });
}

export async function fetchStateTypes(identifiers: string[]): Promise<Map<string, string>> {
  const rows = await Promise.all(
    identifiers.map((id) => call<{ id: string; statusType: string }>("get_issue", { id, fields: ["statusType"] }).catch(() => null)),
  );
  return new Map(rows.filter((r) => !!r).map((r) => [r.id, r.statusType]));
}

export async function searchOpenIssues(term: string): Promise<IssueCandidate[]> {
  // Search ranks closed issues alongside open ones, and `state` takes one value, so ask per open state.
  const groups = await Promise.all(
    ["started", "unstarted", "backlog"].map((state) => call<{ issues: Raw[] }>("list_issues", { query: term, state, limit: 8, fields: FIELDS })),
  );
  return groups
    .flatMap((g) => g.issues)
    .slice(0, 8)
    .map((r) => ({ identifier: r.id, title: r.title, url: r.url, team: teamKey(r.id), project: r.project }));
}

/** Linear's review page for a GitHub PR. `list_diffs`' query is a fuzzy search, so the GitHub URL picks the match. */
export async function linearReviewUrl(prUrl: string): Promise<string | undefined> {
  const m = prUrl.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!m) return undefined;
  const res = await call<{ diffs: { url: string; appUrl: string }[] }>("list_diffs", { owner: m[1], repo: m[2], query: m[3], limit: 25 });
  return res.diffs.find((d) => d.url === prUrl)?.appUrl;
}

export async function fetchIssueDetail(identifier: string): Promise<IssueDetail> {
  type RawComment = { body: string; createdAt: string; author?: string | { name?: string } | null };
  const [issue, comments] = await Promise.all([
    call<{ description?: string | null }>("get_issue", { id: identifier, fields: ["description"] }),
    call<{ comments: RawComment[] }>("list_comments", { issueId: identifier, orderBy: "createdAt", limit: 100 }),
  ]);
  const author = (a: RawComment["author"]) => (typeof a === "string" ? a : a?.name) || "Unknown";
  return {
    description: issue.description ?? "",
    comments: comments.comments
      .map((c) => ({ author: author(c.author), body: c.body, createdAt: c.createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  };
}

export async function issueUuid(identifier: string): Promise<string | undefined> {
  return call<{ uuid: string }>("get_issue", { id: identifier, fields: ["uuid"] }).then((r) => r.uuid, () => undefined);
}

export async function createIssue(d: IssueDraft): Promise<CreatedIssue> {
  const base = { team: d.team, title: d.title, description: d.description || undefined, assignee: "me", state: d.backlog ? "backlog" : "unstarted", parentId: d.parentId };
  const given: CreatedIssue["dropped"] = [...(d.project ? (["project"] as const) : []), ...(d.label ? (["label"] as const) : [])];
  // An unknown project or label name fails the whole call, where the API path skips just that field. Match it by
  // dropping the field Linear names and trying again; any other failure is thrown as is, since save_issue isn't idempotent.
  let keep = given;
  for (;;) {
    const extras = { ...(keep.includes("project") && { project: d.project }), ...(keep.includes("label") && { labels: [d.label] }) };
    try {
      const r = await call<Raw>("save_issue", { ...base, ...extras });
      return { id: r.id, uuid: r.uuid, title: r.title, url: r.url, dropped: given.filter((f) => !keep.includes(f)) };
    } catch (e) {
      const unknown = keep.find((f) => new RegExp(`could not find ${f} "`, "i").test(String(e)));
      if (!unknown) throw e;
      keep = keep.filter((f) => f !== unknown);
    }
  }
}

export async function editIssue(identifier: string, changes: { title?: string; description?: string }) {
  await call("save_issue", { id: identifier, ...changes });
}

export async function commentOnIssue(identifier: string, body: string) {
  await call("save_comment", { issueId: identifier, body });
}

/** A team's project by name, ignoring case, whatever its status. */
export async function findProject(team: string, name: string): Promise<{ name: string; description?: string } | undefined> {
  type Raw = { name: string; summary?: string | null; teams: { key: string }[] };
  const res = await call<{ projects: Raw[] }>("list_projects", { query: name, limit: 50, fields: ["name", "summary", "teams"] });
  const p = res.projects.find((x) => x.name.toLowerCase() === name.toLowerCase() && x.teams.some((t) => t.key === team));
  return p && { name: p.name, description: p.summary?.trim() || undefined };
}

/** `list_projects` finds them, `get_project` has the details, `list_issues` the open issues. */
export async function fetchProjectDetail(name: string, team?: string): Promise<ProjectDetail[]> {
  type Found = { id: string; name: string; teams: { key: string }[] };
  type Full = { name: string; url: string; status: { name: string } | null; summary?: string | null; description?: string | null };
  const found = await call<{ projects: Found[] }>("list_projects", { query: name, limit: 50, fields: ["name", "teams"] });
  const matches = found.projects.filter((p) => p.name.toLowerCase() === name.toLowerCase() && (!team || p.teams.some((t) => t.key === team))).slice(0, 5);
  return Promise.all(
    matches.map(async (m) => {
      const [p, ...groups] = await Promise.all([
        call<Full>("get_project", { query: m.id }),
        ...["triage", "started", "unstarted", "backlog"].map((state) => listAll({ project: m.id, state }, 1, [...FIELDS, "assignee"])),
      ]);
      const issues = (groups as Raw[][]).flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 100);
      return {
        name: p.name,
        url: p.url,
        status: p.status?.name ?? null,
        teams: m.teams.map((t) => t.key),
        description: p.summary?.trim() ?? "",
        content: p.description?.trim() ?? "",
        issues: issues.map((i) => ({ id: i.id, title: i.title, state: i.status, assignee: i.assignee ?? null })),
      };
    }),
  );
}

/** save_project takes team names, not keys. */
export async function createProject(team: { key: string; name: string }, name: string): Promise<string> {
  const r = await call<{ name: string }>("save_project", { name, addTeams: [team.name] });
  return r.name ?? name;
}

/** Uploads a local file to Linear's storage; returns its asset URL for Markdown. */
export async function uploadFile(name: string, contentType: string, body: Buffer): Promise<string> {
  type Prepared = { assetUrl: string; uploadRequest: { url: string; headers: Record<string, string> } };
  const p = await call<Prepared>("prepare_file_upload", { filename: name, contentType, size: body.length });
  // The signed headers go back verbatim, or the PUT is rejected.
  const res = await fetch(p.uploadRequest.url, { method: "PUT", headers: p.uploadRequest.headers, body: new Uint8Array(body) });
  if (!res.ok) throw new Error(`Couldn't upload ${name}: ${res.status}`);
  return p.assetUrl;
}

/** `alto init` data. list_teams has no "my teams" filter, so browsing lists the workspace's teams. */
export async function fetchSetupData(): Promise<SetupData> {
  const since = new Date(Date.now() - 30 * 86_400_000);
  type Team = { key: string; name: string };
  type Project = { name: string; status: { type: string } | null; teams: Team[] };
  const pages = async <T>(tool: string, key: string, args: Record<string, unknown>, max = 4): Promise<T[]> => {
    const out: T[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < max; i++) {
      const res = await call<Record<string, unknown> & { hasNextPage: boolean; cursor?: string }>(tool, { ...args, ...(cursor && { cursor }) });
      out.push(...(res[key] as T[]));
      if (!res.hasNextPage || !res.cursor) break;
      cursor = res.cursor;
    }
    return out;
  };
  const [open, recent, teams, projects, workspace] = await Promise.all([
    Promise.all(["triage", "backlog", "unstarted", "started"].map((state) => listAll({ assignee: "me", state }))).then((g) => g.flat()),
    Promise.all(["completed", "canceled"].map((state) => listAll({ assignee: "me", state, updatedAt: since.toISOString() }, 1))).then((g) => g.flat()),
    pages<Team>("list_teams", "teams", { limit: 250 }),
    pages<Project>("list_projects", "projects", { limit: 50, fields: ["name", "status", "teams"] }),
    call<{ name: string }>("get_workspace", {}).then((w) => w.name, () => "your workspace"),
  ]);
  const parents = await withParentProjects([...open, ...recent]);
  const teamName = new Map(teams.map((t) => [t.key, t.name]));
  const issue = (r: Raw, isOpen: boolean) => ({
    team: teamKey(r.id),
    teamName: teamName.get(teamKey(r.id)) ?? teamKey(r.id),
    project: r.project ?? (r.parentId ? (parents.get(r.parentId) ?? null) : null),
    open: isOpen,
    started: r.statusType === "started",
    doneRecently: !!r.completedAt && new Date(r.completedAt) >= since,
    repos: [] as string[],
  });
  const issues = [...open.map((r) => ({ r, i: issue(r, true) })), ...recent.map((r) => ({ r, i: issue(r, false) }))];
  // PR links aren't in list_issues: read attachments for the 3 newest issues per team/project.
  const newest = new Map<string, typeof issues>();
  for (const x of [...issues].sort((a, b) => b.r.updatedAt.localeCompare(a.r.updatedAt))) {
    const k = `${x.i.team}/${x.i.project ?? ""}`;
    const g = newest.get(k) ?? [];
    if (g.length < 3) newest.set(k, [...g, x]);
  }
  await Promise.all(
    [...newest.values()].flat().map((x) =>
      call<{ attachments?: { url: string }[] }>("get_issue", { id: x.r.id, fields: ["attachments"] }).then(
        (res) => (x.i.repos = (res.attachments ?? []).flatMap((a) => a.url.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1] ?? [])),
        () => {},
      ),
    ),
  );
  const live = projects.filter((p) => p.status?.type !== "completed" && p.status?.type !== "canceled");
  // No cycles flag here: any cycle, current or upcoming, stands in for it (like the API's cyclesEnabled, so a team
  // that just turned cycles on is tagged before its first one starts). Asked only for teams with my issues, a call per team.
  const anyCycle = (team: string) => call<unknown[] | { cycles?: unknown[] }>("list_cycles", { teamId: team }).then((r) => (Array.isArray(r) ? r : (r.cycles ?? [])).length > 0);
  const cycleTeams = new Set(
    (await Promise.all([...new Set(issues.map((x) => x.i.team))].map((k) => anyCycle(k).then((on) => (on ? k : undefined), () => undefined)))).filter((k) => !!k),
  );
  return {
    issues: issues.map((x) => x.i),
    teams: teams.map((t) => ({ key: t.key, name: t.name, projects: live.filter((p) => p.teams.some((pt) => pt.key === t.key)).map((p) => p.name), cycles: cycleTeams.has(t.key) })),
    workspace,
  };
}
