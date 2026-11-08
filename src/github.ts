import { execa } from "execa";
import { type Config, expandHome } from "./config.ts";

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
  mergedAt: string | null;
  /** Linear issue ID from the branch or title, e.g. "SIDE-6" */
  issue?: string;
};

let reposPromise: Promise<string[]> | undefined;

/** owner/name of each configured repo's origin, so work PRs from the same gh account stay out. */
function configuredRepos(config: Config): Promise<string[]> {
  return (reposPromise ??= Promise.all(
    config.projects.map(async (p) => {
      const { stdout } = await execa("git", ["-C", expandHome(p.repo), "remote", "get-url", "origin"], { reject: false });
      return stdout.match(/github\.com[:/](.+?)(?:\.git)?$/)?.[1];
    }),
  ).then((r) => [...new Set(r.filter((x): x is string => !!x))]));
}

const PRS_QUERY = /* GraphQL */ `
  query AltoPRs($open: String!, $merged: String!) {
    open: search(query: $open, type: ISSUE, first: 50) { nodes { ...AltoPR } }
    merged: search(query: $merged, type: ISSUE, first: 50) { nodes { ...AltoPR } }
  }
  fragment AltoPR on PullRequest {
    number title url isDraft reviewDecision headRefName mergedAt
    repository { nameWithOwner }
    commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  }
`;

type RawPR = {
  number: number; title: string; url: string; isDraft: boolean; reviewDecision: PR["review"]; headRefName: string; mergedAt: string | null;
  repository: { nameWithOwner: string };
  commits: { nodes: { commit: { statusCheckRollup: { state: PR["checks"] } | null } }[] };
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
  mergedAt: n.mergedAt,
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
