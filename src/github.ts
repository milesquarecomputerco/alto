import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";
import type { Issue } from "./linear.ts";
import { childRepos, originOf, projectKind } from "./repos.ts";

export type PR = {
  number: number;
  title: string;
  url: string;
  /** owner/name */
  repo: string;
  isDraft: boolean;
  review: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  /** Rollup of the head commit's checks; null when the repo has none */
  checks: "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED" | null;
  /** Conflicts with its base branch. GitHub computes this lazily, so a fresh PR reads false until it has. */
  conflicts: boolean;
  /** GitHub's raw mergeability; UNKNOWN while it's still computing (e.g. right after the base branch moves) */
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  mergedAt: string | null;
  createdAt: string;
  /** Head commit, and when it was committed */
  head: string;
  headAt: string;
  /** Linear issue ID from the branch or title, e.g. "SIDE-6" */
  issue?: string;
};

/** Keyed on the projects list, so a reloaded or edited config is looked up again. */
let reposCache: { projects: Config["projects"]; repos: Promise<Map<string, string>> } | undefined;

/**
 * owner/name of each configured repo's origin → its Rex session label. Scopes searches so work PRs from the same gh account stay out.
 * A folder of repos counts each repo inside it (one level deep).
 */
export function repoProjects(config: Config): Promise<Map<string, string>> {
  if (reposCache?.projects === config.projects) return reposCache.repos;
  const repos = Promise.all(
    config.projects.map(async (p) => {
      const path = expandHome(p.repo);
      if (projectKind(path) === "repos") return { folder: true, repos: childRepos(path).flatMap((c) => originOf(c.path) ?? []), session: p.session };
      const { stdout } = await execa("git", ["-C", path, "remote", "get-url", "origin"], { reject: false });
      const repo = stdout.match(/github\.com[:/](.+?)(?:\.git)?$/)?.[1];
      return { folder: false, repos: repo ? [repo] : [], session: p.session };
    }),
  ).then((r) => {
    // A repo that's also a project of its own belongs to that project, not the folder it sits in.
    const map = new Map<string, string>();
    for (const { repos, session } of [...r.filter((x) => x.folder), ...r.filter((x) => !x.folder)]) for (const repo of repos) map.set(repo, session);
    return map;
  });
  reposCache = { projects: config.projects, repos };
  return repos;
}

const configuredRepos = async (config: Config) => [...(await repoProjects(config)).keys()];

const PRS_QUERY = /* GraphQL */ `
  query AltoPRs($open: String!, $merged: String!) {
    open: search(query: $open, type: ISSUE, first: 50) { nodes { ...AltoPR } }
    merged: search(query: $merged, type: ISSUE, first: 100) { nodes { ...AltoPR } }
  }
  fragment AltoPR on PullRequest {
    number title url isDraft reviewDecision mergeable headRefName mergedAt createdAt
    repository { nameWithOwner }
    commits(last: 1) { nodes { commit { oid committedDate statusCheckRollup { state } } } }
  }
`;

type RawPR = {
  number: number; title: string; url: string; isDraft: boolean; reviewDecision: PR["review"]; mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"; headRefName: string; mergedAt: string | null; createdAt: string;
  repository: { nameWithOwner: string };
  commits: { nodes: { commit: { oid: string; committedDate: string; statusCheckRollup: { state: PR["checks"] } | null } }[] };
};

const issueId = (pr: RawPR) =>
  (pr.headRefName.match(/(?:^|\/)([a-z]+-\d+)(?:-|$)/i)?.[1] ?? pr.title.match(/\b([A-Z]+-\d+)\b/)?.[1])?.toUpperCase();

const toPR = (n: RawPR): PR => ({
  number: n.number,
  title: n.title,
  url: n.url,
  repo: n.repository.nameWithOwner,
  isDraft: n.isDraft,
  review: n.reviewDecision,
  checks: n.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
  conflicts: n.mergeable === "CONFLICTING",
  mergeable: n.mergeable,
  mergedAt: n.mergedAt,
  createdAt: n.createdAt,
  head: n.commits.nodes[0]?.commit.oid ?? "",
  headAt: n.commits.nodes[0]?.commit.committedDate ?? "",
  issue: issueId(n),
});

/** My open PRs, and PRs merged since `since`, in the configured repos. */
export async function fetchPRs(config: Config, since: Date): Promise<{ open: PR[]; merged: PR[] }> {
  const repos = await configuredRepos(config);
  if (!repos.length) return { open: [], merged: [] };
  const scope = `is:pr author:@me ${repos.map((r) => `repo:${r}`).join(" ")}`;
  const day = since.toISOString().slice(0, 10);
  const { stdout } = await execa("gh", [
    "api", "graphql",
    "-f", `query=${PRS_QUERY}`,
    "-f", `open=${scope} is:open sort:updated-desc`,
    "-f", `merged=${scope} is:merged merged:>=${day} sort:updated-desc`,
  ], { timeout: 15_000 });
  const { data } = JSON.parse(stdout) as { data: { open: { nodes: RawPR[] }; merged: { nodes: RawPR[] } } };
  return {
    open: data.open.nodes.map(toPR),
    // merged: is date-granular in UTC; trim to the exact cutoff.
    merged: data.merged.nodes.map(toPR).filter((p) => p.mergedAt && new Date(p.mergedAt) >= since),
  };
}

const ACTIVITY_QUERY = /* GraphQL */ `
  query AltoPRActivity($created: String!, $merged: String!) {
    created: search(query: $created, type: ISSUE, first: 100) { nodes { ...AltoPR } }
    merged: search(query: $merged, type: ISSUE, first: 100) { nodes { ...AltoPR } }
  }
  ${PRS_QUERY.slice(PRS_QUERY.indexOf("fragment"))}
`;

/** My PRs opened or merged in [start, end), in one search call per kind (search is rate-limited to ~30/min). */
export async function fetchPRActivity(config: Config, start: Date, end: Date): Promise<{ opened: PR[]; merged: PR[] }> {
  const repos = await configuredRepos(config);
  if (!repos.length) return { opened: [], merged: [] };
  const scope = `is:pr author:@me ${repos.map((r) => `repo:${r}`).join(" ")}`;
  // Search dates are UTC days; pad a day each side, then trim to the exact local range.
  const day = (d: Date, pad: number) => new Date(d.getTime() + pad * 86_400_000).toISOString().slice(0, 10);
  const range = `${day(start, -1)}..${day(end, 1)}`;
  const { stdout } = await execa("gh", [
    "api", "graphql",
    "-f", `query=${ACTIVITY_QUERY}`,
    "-f", `created=${scope} created:${range}`,
    "-f", `merged=${scope} is:merged merged:${range}`,
  ], { timeout: 20_000 });
  const { data } = JSON.parse(stdout) as { data: { created: { nodes: RawPR[] }; merged: { nodes: RawPR[] } } };
  const inRange = (iso: string | null) => !!iso && new Date(iso) >= start && new Date(iso) < end;
  return {
    opened: data.created.nodes.map(toPR).filter((p) => inRange(p.createdAt)),
    merged: data.merged.nodes.map(toPR).filter((p) => inRange(p.mergedAt)),
  };
}

/** How far back merged PRs still count toward an issue's PRs. */
const PR_LOOKBACK_MS = 90 * 86_400_000;

/** My open and recently merged PRs, for `withPRs`. */
export const fetchIssuePRs = (config: Config): Promise<PR[]> =>
  fetchPRs(config, new Date(Date.now() - PR_LOOKBACK_MS)).then((r) => [...r.open, ...r.merged]);

/**
 * Fills PR counts and links (newest first) from GitHub, for issues without a PR linked in Linear: all of them on the
 * MCP path, and any on the API path when Linear's GitHub integration is off or doesn't cover the repo.
 * Matches by the issue ID in the PR's branch or title.
 */
export function withPRs(issues: Issue[], prs: PR[]): Issue[] {
  const byIssue = new Map<string, PR[]>();
  for (const p of prs) if (p.issue) byIssue.set(p.issue, [...(byIssue.get(p.issue) ?? []), p]);
  const fill = (i: Issue): Issue => {
    const children = i.children.map(fill);
    const mine = byIssue.get(i.identifier);
    if (i.prUrls.length || !mine) return { ...i, children };
    const newest = mine.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...i, prs: newest.length, prUrls: newest.map((p) => p.url), children };
  };
  return issues.map(fill);
}

/** "owner/name#12" for a PR URL. */
export const prLabel = (url: string) => url.match(/github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/)?.slice(1).join("#") ?? url;

/** Asks GitHub for the PR itself: search can list a PR as open for a while after it's merged. */
export async function isOpen(url: string): Promise<boolean> {
  const { stdout } = await execa("gh", ["pr", "view", url, "--json", "state"], { timeout: 15_000 });
  return (JSON.parse(stdout) as { state: string }).state === "OPEN";
}

/**
 * Merges each of an issue's PRs (one per repo in a folder of repos) in turn, like mergePR. With several, one that's
 * already merged or closed is skipped without a warning, unless none of them was open.
 */
export async function mergePRs(urls: string[]): Promise<string | void> {
  if (urls.length === 1) return mergePR(urls[0]!);
  const warnings: string[] = [];
  let notOpen = 0;
  for (const url of urls) {
    const w = await mergePR(url).catch((e: Error) => e.message.split("\n")[0]!);
    if (w && / is (merged|closed)$/.test(w)) notOpen++;
    else if (w) warnings.push(`${prLabel(url)}: ${w}`);
  }
  if (notOpen === urls.length) return "No open PRs to merge";
  return warnings.join("; ") || undefined;
}

/**
 * Merges a PR by URL: squash if the repo allows it, else merge, else rebase. Returns a warning when it didn't merge cleanly.
 * Deletes the remote branch itself (unless the repo does on merge); `--delete-branch` would also touch the local branch,
 * which is checked out in the issue's worktree. alto's cleanup removes that later.
 */
export async function mergePR(url: string): Promise<string | void> {
  const [, repo, number] = url.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/) ?? [];
  if (!repo || !number) return `Not a GitHub PR URL: ${url}`;
  const view = async (args: string[]) => JSON.parse((await execa("gh", args, { timeout: 15_000 })).stdout);
  const [pr, settings] = await Promise.all([
    view(["pr", "view", url, "--json", "state,headRefName,mergeable"]) as Promise<{ state: string; headRefName: string; mergeable: string }>,
    view(["repo", "view", repo, "--json", "squashMergeAllowed,mergeCommitAllowed,deleteBranchOnMerge"]) as Promise<{
      squashMergeAllowed: boolean; mergeCommitAllowed: boolean; deleteBranchOnMerge: boolean;
    }>,
  ]);
  if (pr.state !== "OPEN") return `PR #${number} is ${pr.state.toLowerCase()}`;
  if (pr.mergeable === "CONFLICTING") return `PR #${number} has merge conflicts; not merged`;
  const method = settings.squashMergeAllowed ? "--squash" : settings.mergeCommitAllowed ? "--merge" : "--rebase";
  await execa("gh", ["pr", "merge", url, method], { timeout: 60_000 });
  if (settings.deleteBranchOnMerge) return;
  const del = await execa("gh", ["api", "-X", "DELETE", `repos/${repo}/git/refs/heads/${pr.headRefName}`], { reject: false });
  if (del.exitCode) return `Merged #${number}; couldn't delete branch ${pr.headRefName}`;
}
