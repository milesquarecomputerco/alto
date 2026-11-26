import type { Issue, IssueDetail } from "../linear.ts";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Linear markdown → what briefLines can show: escapes dropped, headings down to h3, images as a placeholder. */
const tidy = (md: string) =>
  md
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => `[image${alt ? `: ${alt}` : ""}]`)
    .replace(/^#{1,6} /gm, "### ")
    .trim();

/** The issue as markdown for BriefView: title, a meta dek, description, sub-issues, comments (oldest first). */
export function detailMarkdown(issue: Issue, detail: IssueDetail): string {
  const meta = [
    issue.state.name,
    issue.project ?? issue.team,
    ...issue.labels,
    issue.subIssues.total && `${issue.subIssues.done}/${issue.subIssues.total} sub-issues`,
    issue.prs && `${issue.prs} PR${issue.prs > 1 ? "s" : ""}`,
  ].filter(Boolean);
  const parts = [`# ${issue.identifier} ${issue.title}`, meta.join(" · "), "## Description", tidy(detail.description) || "No description."];
  if (issue.children.length) parts.push("## Sub-issues", issue.children.map((c) => `- ${c.identifier} ${c.title} · ${c.state.name}`).join("\n"));
  parts.push(`## Comments${detail.comments.length ? ` (${detail.comments.length})` : ""}`);
  if (!detail.comments.length) parts.push("None.");
  for (const c of detail.comments) parts.push(`### ${c.author} · ${when(c.createdAt)}`, tidy(c.body));
  return parts.join("\n\n");
}
