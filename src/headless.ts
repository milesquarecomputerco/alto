import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { agentsByIssue } from "./agents.ts";
import { closeAgentPane } from "./autoclose.ts";
import { openCaptain } from "./captain.ts";
import { type Config, configuredProjects, loadConfig } from "./config.ts";
import { fetchPRs, mergePRs, withPRs } from "./github.ts";
import { claudeProjectDir, claudeSessionFor, issueLand, type LaunchMode, launch, noPrMessage, projectForIssue, resume } from "./launch.ts";
import { agentBusy, landIssue, landQuestion, LandConflict, planLand } from "./land.ts";
import { commentOnIssue, createIssue, editIssue, fetchIssue, fetchIssues, fetchProjectDetail, findProject, isFinished, type Issue, issueUuid, viaMcp } from "./linear.ts";
import { rexKey } from "./keys.ts";
import { fetchSetupData, findPlaces, type Pick, recommend, suggestRepo } from "./init.ts";
import { isClaude } from "./names.ts";
import { answerQuestion, type Pending, pendingQuestions, waitForQuestion } from "./questions.ts";
import { addNewProject, cleanPath, myRepo, newProjectFolder, planFolder, slugOf, titled, usualTeam } from "./newproject.ts";
import * as rex from "./rex.ts";
import { currentReview, mergeReview, notReady, openReview, readyReviews, waitForReview } from "./reviews.ts";
import { pausedIssues, readState, setPaused } from "./state.ts";

/**
 * Headless verbs (`alto agents`, `alto send SIDE-12 "…"` …): the TUI's actions for scripts and agents. Each prints a
 * line for people, or one JSON object with --json (`ok: false` and `error` on failure, exit code 1). What the TUI
 * asks y/N about asks here too on a terminal; elsewhere it needs --yes.
 */

export const HEADLESS = ["agents", "ls", "send", "launch", "pause", "resume", "close", "merge", "tail", "file", "comment", "edit", "captain", "questions", "answer", "reviews", "review", "new", "project"] as const;
type Verb = (typeof HEADLESS)[number];

const OPTIONS = {
  json: { type: "boolean" },
  yes: { type: "boolean", short: "y" },
  bg: { type: "boolean" },
  split: { type: "boolean" },
  task: { type: "string" },
  lines: { type: "string", short: "n" },
  description: { type: "string", short: "d" },
  title: { type: "string" },
  parent: { type: "string" },
  team: { type: "string" },
  project: { type: "string" },
  label: { type: "string" },
  backlog: { type: "boolean" },
  wait: { type: "boolean" },
  folder: { type: "string" },
  session: { type: "string" },
  "no-github": { type: "boolean" },
} as const;

type Opts = {
  json: boolean;
  yes: boolean;
  bg: boolean;
  split: boolean;
  task?: string;
  lines?: string;
  description?: string;
  title?: string;
  parent?: string;
  team?: string;
  project?: string;
  label?: string;
  backlog?: boolean;
  wait?: boolean;
  folder?: string;
  session?: string;
  "no-github"?: boolean;
};
type Ctx = { opts: Opts; args: string[]; config: Config };

/** A result: `text` for people, `data` merged into the JSON object. */
type Out = { text: string; data?: Record<string, unknown>; failed?: boolean };

const ISSUE_ID = /^[A-Za-z]+-\d+$/;
/** How far back merged PRs still count toward an issue's PRs on the MCP path (as in the TUI). */
const PR_LOOKBACK_MS = 90 * 86_400_000;

function issueArg(ctx: Ctx, usage: string): string {
  const id = ctx.args[0];
  if (!id || !ISSUE_ID.test(id)) throw new Error(`Usage: alto ${usage}`);
  return id.toUpperCase();
}

const modeOf = (o: Opts): LaunchMode => (o.split ? "split" : "tab");

/** y/N on a terminal; elsewhere (scripts, agents, --json) only with --yes. */
async function confirm({ opts }: { opts: Opts }, question: string): Promise<boolean> {
  if (opts.yes) return true;
  if (opts.json || !process.stdin.isTTY) throw new Error(`${question} Pass --yes to confirm.`);
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  return /^y/i.test(answer.trim());
}

async function liveAgents() {
  const tree = await rex.snapshot();
  return { tree, agents: agentsByIssue(tree) };
}

/** `alto agents`: every open issue agent pane and its state. */
async function agentsVerb(): Promise<Out> {
  const { tree, agents } = await liveAgents();
  const label = new Map(tree.map((s) => [s.sessionId, s.label]));
  const list = [...agents].map(([issue, a]) => ({
    issue,
    state: a.block?.status?.state ?? null,
    msg: a.block?.status?.msg ?? null,
    updatedAt: a.block?.status?.updatedAt ?? null,
    claude: isClaude(a.block),
    session: label.get(a.sessionId!) ?? null,
    sessionId: a.sessionId,
    windowId: a.windowId,
    blockId: a.block?.blockId,
    cwd: a.block?.process?.cwd ?? null,
  }));
  const text = list.length ? list.map((a) => [a.issue.padEnd(10), (a.state ?? "-").padEnd(8), (a.session ?? "").padEnd(14), a.msg ?? ""].join(" ").trimEnd()).join("\n") : "No agents open";
  return { text, data: { agents: list } };
}

/** `alto ls`: my open issues (sub-issues flattened, with `parent`), each with its agent's state and whether it's paused. */
async function lsVerb(ctx: Ctx): Promise<Out> {
  const [issues, prs, live] = await Promise.all([
    fetchIssues(),
    viaMcp() ? fetchPRs(ctx.config, new Date(Date.now() - PR_LOOKBACK_MS)).then((r) => [...r.open, ...r.merged], () => undefined) : undefined,
    // Rex down shouldn't hide the issues.
    liveAgents().catch(() => undefined),
  ]);
  const paused = pausedIssues();
  const full = prs ? withPRs(issues, prs) : issues;
  const row = (i: Issue, parent: string | null) => ({
    id: i.identifier,
    title: i.title,
    state: i.state.name,
    stateType: i.state.type,
    team: i.team,
    project: i.project,
    parent,
    url: i.url,
    branch: i.branchName,
    prUrls: i.prUrls,
    agent: live ? (live.agents.get(i.identifier)?.block?.status?.state ?? (live.agents.has(i.identifier) ? "open" : null)) : undefined,
    paused: paused.has(i.identifier),
  });
  const rows = full.flatMap((i) => [row(i, null), ...i.children.filter((c) => !isFinished(c.state.type)).map((c) => row(c, i.identifier))]);
  const text = rows
    .map((r) => [(r.parent ? `  ${r.id}` : r.id).padEnd(11), r.state.padEnd(12), (r.paused ? "paused" : (r.agent ?? "")).padEnd(8), r.title].join(" "))
    .join("\n");
  return { text: (live ? "" : "(Rex unavailable: agent states unknown)\n") + text, data: { issues: rows } };
}

/** Message text: the rest of the args, else stdin when piped. Newlines become spaces: in Claude's input box one would submit early. */
async function messageText(rest: string[]): Promise<string> {
  let text = rest.join(" ");
  if (!text && !process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    text = Buffer.concat(chunks).toString("utf8");
  }
  return text.trim().replace(/\s*\n\s*/g, " ");
}

/** `alto send <ID> <text>`: types a message into the issue's open Claude pane and presses Enter (queued if it's mid-task). Refuses one with a prompt open, where typing would answer it. */
async function sendVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, 'send <ISSUE-ID> "<text>"');
  const text = await messageText(ctx.args.slice(1));
  if (!text) throw new Error('Usage: alto send <ISSUE-ID> "<text>" (or pipe the text in)');
  const agent = (await liveAgents()).agents.get(id);
  if (!agent?.sessionId || !agent.block) throw new Error(`${id} has no open agent; start it with \`alto launch ${id}\` or \`alto resume ${id}\``);
  if (!isClaude(agent.block)) throw new Error(`${id}'s pane isn't running Claude Code`);
  const state = agent.block.status?.state ?? null;
  const question = pendingQuestions().find((q) => q.issue === id);
  if (question) throw new Error(`Not sent: ${id} has a question open. Answer it with \`alto answer ${question.id} "<answer>"\`, or in its tab`);
  if (state === "blocked") throw new Error(`Not sent: ${id} has a prompt open in its tab, and typing would answer it. Answer it there first`);
  await rex.runInBlock(agent.sessionId, agent.block.blockId, text);
  return { text: `Sent to ${id}${state ? ` (was ${state})` : ""}`, data: { issue: id, state } };
}

/** Piped-in text with its line breaks, for Markdown bodies. */
async function stdinText(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8").trim();
}

/** `-d -`: an empty read is a forgotten pipe, not a request to clear the description (`-d ""` does that). */
async function descriptionOpt(d: string | undefined, verb: "file" | "edit"): Promise<string | undefined> {
  if (d !== "-") return d;
  const text = await stdinText();
  if (!text) throw new Error(`-d - reads the description from stdin, and none was piped in${verb === "edit" ? '. To clear it, pass -d ""' : ""}`);
  return text;
}

/** Linear's own not-found errors are written for API callers; an agent needs to know only that the ID is wrong. */
function notFound(id: string) {
  return (e: unknown): never => {
    throw /could not find (referenced )?issue|entity not found/i.test(String(e)) ? new Error(`Couldn't find ${id}`) : e;
  };
}

/**
 * `alto file "<title>"`: files an issue through alto's Linear connection, so agents in harnesses without Linear tools
 * can file follow-ups. Team and project come from --team/--project, else the parent, else the agent's own issue (ALTO_ISSUE),
 * which --team skips.
 */
async function fileVerb(ctx: Ctx): Promise<Out> {
  const usage = 'file "<title>" [-d "<description>" | -d -] [--parent ID] [--team KEY] [--project NAME] [--label NAME] [--backlog]';
  const title = ctx.args.join(" ").trim();
  if (!title) throw new Error(`Usage: alto ${usage}`);
  const o = ctx.opts;
  const parent = o.parent?.toUpperCase();
  // --team means the agent is filing elsewhere, so its own issue no longer says where.
  const around = parent ?? (o.team ? undefined : process.env.ALTO_ISSUE?.toUpperCase());
  const context = around ? await fetchIssue(around).catch(notFound(around)) : undefined;
  const team = o.team?.toUpperCase() ?? context?.team;
  if (!team) throw new Error(`No team: pass --team, --parent, or run it from an agent pane alto launched. Usage: alto ${usage}`);
  const parentId = parent ? await issueUuid(parent) : undefined;
  if (parent && !parentId) throw new Error(`Couldn't find ${parent}`);
  const description = await descriptionOpt(o.description, "file");
  const project = o.project ?? context?.project ?? null;
  const issue = await createIssue({ team, project, title, description, label: o.label ?? null, backlog: o.backlog, parentId });
  const names = { project: `project "${project}"`, label: `label "${o.label}"` };
  const dropped = issue.dropped.length ? `\nFiled without ${issue.dropped.map((f) => names[f]).join(" or ")}: not found in ${team}` : "";
  return {
    text: `Filed ${issue.id}: ${issue.title}${issue.url ? `\n${issue.url}` : ""}${dropped}`,
    data: { issue: issue.id, title: issue.title, url: issue.url ?? null, dropped: issue.dropped },
  };
}

/** `alto comment <ID> "<text>"`: comments on an issue through alto's Linear connection (Markdown; or pipe it in). */
async function commentVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, 'comment <ISSUE-ID> "<text>"');
  const body = ctx.args.slice(1).join(" ").trim() || (await stdinText());
  if (!body) throw new Error('Usage: alto comment <ISSUE-ID> "<text>" (or pipe the text in)');
  await commentOnIssue(id, body).catch(notFound(id));
  return { text: `Commented on ${id}`, data: { issue: id } };
}

/** `alto edit <ID> [--title "<title>"] [-d "<description>" | -d -]`: retitles or rescopes an issue through alto's Linear connection. */
async function editVerb(ctx: Ctx): Promise<Out> {
  const usage = 'edit <ISSUE-ID> [--title "<title>"] [-d "<description>" | -d -]';
  const id = issueArg(ctx, usage);
  const title = ctx.opts.title?.trim();
  const description = await descriptionOpt(ctx.opts.description, "edit");
  if (!title && description === undefined) throw new Error(`Nothing to change. Usage: alto ${usage}`);
  await editIssue(id, { title, description }).catch(notFound(id));
  const changed = [title && "title", description !== undefined && "description"].filter(Boolean).join(" and ");
  return { text: `Updated ${id}'s ${changed}`, data: { issue: id } };
}

/** Run by the captain, whose pane sets this; its allow list can't limit flags. */
const fromCaptain = () => process.env.ALTO_CAPTAIN === "1";

const launchData = (action: string, issue: string, r?: Awaited<ReturnType<typeof launch>>) => ({
  issue,
  action,
  ...(r && { sessionId: r.launch.sessionId, windowId: r.launch.windowId, blockId: r.launch.blockId, worktree: r.launch.worktree, warning: r.warning }),
});

/**
 * `alto launch <ID> [--bg] [--split] [--task "<text>"]`: like enter in the TUI. Starts the issue's agent, resuming its old
 * conversation when it's finished or paused, or focuses it when already open. --task replaces the launch prompt (a
 * resume sends it as the next message).
 */
async function launchVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, 'launch <ISSUE-ID> [--bg] [--split] [--task "<text>"]');
  // The captain only starts issues as written: what it reads in agents' output can't become an agent's instructions here.
  if (fromCaptain() && ctx.opts.task !== undefined) throw new Error("The captain can't use --task; put it in the issue");
  const focus = !ctx.opts.bg && !fromCaptain();
  const agent = (await liveAgents()).agents.get(id);
  if (agent?.sessionId) {
    if (!focus) return { text: `${id} is already running`, data: launchData("running", id) };
    await rex.jumpTo(agent.sessionId, agent.windowId, agent.block?.blockId);
    setPaused([id], false);
    return { text: `Focused ${id}`, data: launchData("focused", id) };
  }
  const issue = await fetchIssue(id);
  const prev = readState().launches[id];
  const resuming = isFinished(issue.state.type) || (pausedIssues().has(id) && !!prev && !!claudeSessionFor(prev));
  if (!resuming && !projectForIssue(issue, ctx.config)) throw new Error(`No project configured for ${issue.team}${issue.project ? ` / ${issue.project}` : ""}; launch ${id} from alto to pick a repo`);
  const r = resuming ? await resume(issue, ctx.config, modeOf(ctx.opts), focus, ctx.opts.task) : await launch(issue, ctx.config, modeOf(ctx.opts), focus, ctx.opts.task);
  setPaused([id], false);
  const verb = resuming ? "Resumed" : "Launched";
  return { text: `${verb} ${id}${r.warning ? ` (${r.warning})` : ""}`, data: launchData(resuming ? "resumed" : "launched", id, r) };
}

/** `alto resume <ID> [--bg] [--split] [--task "<text>"]`: reopens the issue's last Claude conversation in a new pane and unpauses it. */
async function resumeVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, 'resume <ISSUE-ID> [--bg] [--split] [--task "<text>"]');
  if ((await liveAgents()).agents.has(id)) throw new Error(`${id} is already running`);
  const r = await resume(await fetchIssue(id), ctx.config, modeOf(ctx.opts), !ctx.opts.bg, ctx.opts.task);
  setPaused([id], false);
  return { text: `Resumed ${id}${r.warning ? ` (${r.warning})` : ""}`, data: launchData("resumed", id, r) };
}

/** `alto pause <ID>`: closes the agent's pane and moves the issue to Paused, like z. Its conversation is kept for resume. */
async function pauseVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, "pause <ISSUE-ID> [--yes]");
  const { tree, agents } = await liveAgents();
  const agent = agents.get(id);
  if (!agent?.block && pausedIssues().has(id)) return { text: `${id} is already paused`, data: { issue: id, closed: false } };
  const state = agent?.block?.status?.state;
  if ((state === "working" || state === "blocked") && !(await confirm(ctx, `${id}'s agent is ${state === "working" ? "working" : "waiting on you"}. Close it and pause?`)))
    return { text: "Not paused.", data: { issue: id, closed: false }, failed: true };
  if (agent?.block) await closeAgentPane(agent, tree);
  setPaused([id], true);
  return { text: `Paused ${id}`, data: { issue: id, closed: !!agent?.block } };
}

/**
 * `alto close <ID> [agent block] [--yes]`: closes the issue's agent and every pane in its worktree, then removes the
 * worktree, like X. Rex's cmd+shift+x runs it in a popup over the agent's tab, passing the agent's block; the popup
 * isn't in the worktree, so it outlives the panes it closes.
 */
async function closeVerb(ctx: Ctx): Promise<Out> {
  const { closeIssue, closePrompt, issueWorktrees } = await import("./cleanup.ts");
  const id = issueArg(ctx, "close <ISSUE-ID> [agent block ID] [--yes]");
  const [tree, ws] = await Promise.all([rex.snapshot(), issueWorktrees(ctx.config, id).catch(() => [])]);
  const agentBlock = ctx.args[1] ?? agentsByIssue(tree).get(id)?.block?.blockId;
  const agent = tree.flatMap((s) => s.windows.flatMap((w) => w.blocks)).find((b) => b.blockId === agentBlock);
  if (!agent && !ws.length) throw new Error(`${id} has no agent or worktree to close`);
  if (!(await confirm(ctx, closePrompt(id, agent?.status?.state, ws)))) return { text: "Not closed.", data: { issue: id }, failed: true };
  return { text: await closeIssue(ctx.config, tree, id, agent?.blockId, ws), data: { issue: id, worktrees: ws.map((w) => w.path) } };
}

/** `alto merge <ID> [--yes]`: merges the issue's PRs (one per repo in a folder of repos), like M. */
async function mergeVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, "merge <ISSUE-ID> [--yes]");
  let issue = await fetchIssue(id);
  // The MCP has no PR attachments: match my PRs from gh instead, as the TUI does.
  if (viaMcp()) issue = withPRs([issue], (await fetchPRs(ctx.config, new Date(Date.now() - PR_LOOKBACK_MS)).then((r) => [...r.open, ...r.merged])))[0]!;
  const land = issueLand(issue, ctx.config);
  if (land.mode === "local") return landVerb(ctx, issue);
  const prs = issue.prUrls;
  if (!prs.length) throw new Error(noPrMessage(id, land));
  const what = prs.length > 1 ? `${id}'s ${prs.length} PRs` : `${id}'s PR #${prs[0]!.split("/").pop()}`;
  if (!(await confirm(ctx, `Merge ${what}?`))) return { text: "Not merged.", data: { issue: id, prs }, failed: true };
  const warning = (await mergePRs(prs)) || undefined;
  // mergePR's only warning after a merge is a branch it couldn't delete ("Merged #12; couldn't delete …").
  const failed = !!warning && !warning.includes("Merged #");
  return { text: warning ?? `Merged ${what}`, data: { issue: id, prs, warning }, failed };
}

/** `alto merge` for an issue whose work lands locally: rebase onto the local default branch, then mark it Done. */
async function landVerb(ctx: Ctx, issue: Issue): Promise<Out> {
  const id = issue.identifier;
  const busy = agentBusy(id, (await liveAgents().catch(() => undefined))?.agents.get(id)?.block?.status?.state);
  if (busy) throw new Error(busy);
  const plan = await planLand(ctx.config, issue);
  const data = { issue: id, base: plan.base, commits: plan.commits };
  if (!(await confirm(ctx, landQuestion(plan)))) return { text: "Not landed.", data, failed: true };
  try {
    const warning = await landIssue(plan, issue);
    return { text: warning ?? `Landed ${id} on ${plan.base}`, data: { ...data, warning } };
  } catch (e) {
    if (e instanceof LandConflict) return { text: `${e.message}. C in alto has its agent rebase and resolve them`, data: { ...data, conflict: true }, failed: true };
    throw e;
  }
}

type Turn = { role: "user" | "assistant" | "tool"; at: string; text: string };
type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> };
type Rec = { type?: string; isSidechain?: boolean; isMeta?: boolean; timestamp?: string; message?: { content?: string | Block[] } };

/** A tool call in one line: its name and the input that says what it did. */
function toolLine(b: Block): string {
  const i = b.input ?? {};
  const what = [i.description, i.command, i.file_path, i.pattern, i.url, i.prompt].find((v) => typeof v === "string") as string | undefined;
  const one = what?.replace(/\s+/g, " ").trim();
  return one ? `${b.name}: ${one.length > 120 ? `${one.slice(0, 119)}…` : one}` : (b.name ?? "tool");
}

/** Prompts, replies and tool calls from a Claude transcript, oldest first. Skips tool results, thinking, subagents and meta records. */
export function transcriptTurns(jsonl: string): Turn[] {
  const out: Turn[] = [];
  for (const line of jsonl.split("\n")) {
    let r: Rec;
    try {
      r = JSON.parse(line) as Rec;
    } catch {
      continue;
    }
    if ((r.type !== "user" && r.type !== "assistant") || r.isSidechain || r.isMeta) continue;
    const at = r.timestamp ?? "";
    const content = r.message?.content;
    if (typeof content === "string") {
      if (r.type === "user" && content.trim()) out.push({ role: "user", at, text: content.trim() });
      continue;
    }
    for (const b of content ?? []) {
      if (b.type === "text" && b.text?.trim()) out.push({ role: r.type, at, text: b.text.trim() });
      else if (b.type === "tool_use") out.push({ role: "tool", at, text: toolLine(b) });
    }
  }
  return out;
}

/** `alto tail <ID> [-n N]`: the last N turns (default 10) of the issue's Claude conversation. */
async function tailVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, "tail <ISSUE-ID> [-n N]");
  const n = Number(ctx.opts.lines ?? 10);
  if (!Number.isInteger(n) || n < 1) throw new Error("-n takes a positive whole number");
  const l = readState().launches[id];
  const session = l && claudeSessionFor(l);
  if (!l || !session) throw new Error(`No Claude session recorded for ${id}`);
  const file = join(claudeProjectDir(l.worktree), `${session}.jsonl`);
  if (!existsSync(file)) throw new Error(`No transcript yet for ${id} (${file})`);
  const turns = transcriptTurns(readFileSync(file, "utf8")).slice(-n);
  const label = { user: "you", assistant: "claude", tool: "→" } as const;
  const text = turns.map((t) => (t.role === "tool" ? `  → ${t.text}` : `${label[t.role]}: ${t.text}`)).join("\n\n");
  return { text: text || `${id}'s conversation is empty`, data: { issue: id, session, transcript: file, turns } };
}

/** `alto captain [--bg]`: like 0 in the TUI. Focuses the captain, or starts it in its own Rex session. */
async function captainVerb(ctx: Ctx): Promise<Out> {
  const { warning, ...r } = await openCaptain(ctx.config, !ctx.opts.bg);
  const text = { focused: "Focused the captain", running: "The captain is already running", started: "Started the captain" }[r.action];
  return { text: `${text}${warning ? ` (${warning})` : ""}`, data: { ...r, warning } };
}

function questionText(q: Pending): string {
  const lines = q.questions.flatMap((x, i) => [
    `  ${i + 1}. ${x.question}${x.multiSelect ? " (pick any)" : ""}`,
    ...(x.options ?? []).map((o) => `     - ${o.label}${o.description ? `: ${o.description}` : ""}`),
  ]);
  return [q.id, ...lines].join("\n");
}

/** `alto questions [--wait]`: agents' open AskUserQuestion prompts. --wait blocks until there's one no earlier --wait reported. */
async function questionsVerb(ctx: Ctx): Promise<Out> {
  const list = ctx.opts.wait ? await waitForQuestion() : pendingQuestions();
  return { text: list.map(questionText).join("\n\n") || "No open questions", data: { questions: list.map(({ pid: _, ...q }) => q) } };
}

/** `alto answer <QUESTION-ID> "<answer>"…`: answers an agent's open prompt, one argument per question. */
async function answerVerb(ctx: Ctx): Promise<Out> {
  const [id, ...answers] = ctx.args;
  if (!id || !answers.length) throw new Error('Usage: alto answer <QUESTION-ID> "<answer>" ["<next question\'s answer>" …] (IDs: `alto questions`)');
  const q = await answerQuestion(id, answers);
  return { text: `Answered ${q.id}`, data: { id: q.id, issue: q.issue } };
}

/** `alto reviews [--wait]`: PRs ready to review. --wait blocks until there's one no earlier --wait reported at its current commit. */
async function reviewsVerb(ctx: Ctx): Promise<Out> {
  const list = ctx.opts.wait ? await waitForReview(ctx.config) : await readyReviews(ctx.config);
  const reviews = list.map((p) => ({ issue: p.issue, title: p.title, number: p.number, url: p.url, checks: p.checks ? "pass" : "none" }));
  const text = reviews.map((r) => `${r.issue!.padEnd(10)} #${r.number} ${r.title}${r.checks === "none" ? " (no checks)" : ""}\n  ${r.url}`).join("\n");
  const current = await currentReview();
  const open = current ? { issue: current.issue, url: current.url } : null;
  return { text: text || "No PRs ready to review", data: { reviews, open } };
}

/** `alto review <ID> [PR URL]`: opens the issue's PR in a split beside the captain's chat. */
async function reviewVerb(ctx: Ctx): Promise<Out> {
  const id = issueArg(ctx, "review <ISSUE-ID> [PR URL]");
  const { pr, blockId, onGitHub, others } = await openReview(ctx.config, id, ctx.args[1]);
  const problems = notReady(pr);
  const notes = [
    problems.length && `Not ready: ${problems.join(", ")}.`,
    onGitHub && "Linear hasn't synced it, so it's open on GitHub.",
    others && !ctx.args[1] && `${id} has ${others} more open PR${others === 1 ? "" : "s"}; pass a URL to pick one.`,
    `${rexKey("cmd+shift+o")} goes to its agent, ${rexKey("cmd+shift+m")} merges it.`,
  ].filter(Boolean);
  return { text: `Opened ${id}'s PR #${pr.number} beside the captain. ${notes.join(" ")}`, data: { issue: id, url: pr.url, blockId, problems } };
}

/** `alto merge-review`: what cmd+shift+m runs in the captain's tab. Not a verb, and always asks: only the shortcut merges a review. */
export async function mergeReviewCommand() {
  try {
    if (!process.stdin.isTTY) throw new Error(`Press ${rexKey("cmd+shift+m")} in the captain's tab to merge the PR open there`);
    const ask = (question: string) => confirm({ opts: { json: false, yes: false, bg: false, split: false } }, question);
    if (!(await mergeReview(loadConfig(), ask, console.log))) process.exitCode = 1;
  } catch (e) {
    process.exitCode = 1;
    console.error((e as Error).message);
  }
}

/** `alto project ["<name>"] [--team KEY]`: a Linear project's details and open issues; without a name, the projects alto covers. */
async function projectVerb(ctx: Ctx): Promise<Out> {
  const name = ctx.args.join(" ").trim();
  if (!name) {
    const projects = ctx.config.projects.map((p) => ({ team: p.team, project: p.project ?? null, session: p.session }));
    return { text: projects.map((p) => `${p.team} / ${p.project ?? "(whole team)"}${p.session === p.project ? "" : ` · ${p.session}`}`).join("\n") || "No projects in alto", data: { projects } };
  }
  const found = await fetchProjectDetail(name, ctx.opts.team?.toUpperCase());
  if (!found.length) throw new Error(`No Linear project named ${name}${ctx.opts.team ? ` in ${ctx.opts.team.toUpperCase()}` : ""}. \`alto project\` lists the ones in alto`);
  if (found.length > 1) throw new Error(`${found.length} projects are named ${name}, in ${found.map((p) => p.teams.join("+")).join(", ")}: pass --team KEY`);
  const p = found[0]!;
  const issues = p.issues.map((i) => `${i.id.padEnd(10)} ${i.state.padEnd(12)} ${i.title}${i.assignee ? ` (${i.assignee})` : ""}`);
  const text = [
    `${p.teams.join("+")} / ${p.name}${p.status ? ` · ${p.status}` : ""}\n${p.url}`,
    p.description,
    p.content,
    issues.length ? `Open issues${issues.length === 100 ? " (the 100 most recently updated)" : ""}:\n${issues.join("\n")}` : "No open issues",
  ];
  return { text: text.filter(Boolean).join("\n\n"), data: { project: p } };
}

/** `alto new "<name>"`: adds a Linear project to alto, creating its folder, GitHub repo and the project itself where they're missing. */
async function newVerb(ctx: Ctx): Promise<Out> {
  const typed = ctx.args.join(" ").trim();
  if (!typed) throw new Error('Usage: alto new "<name>" [--team KEY] [--folder PATH] [--session NAME] [--no-github]');
  const o = ctx.opts;
  const data = await fetchSetupData();
  const key = o.team?.toUpperCase() ?? usualTeam() ?? (data.teams.length === 1 ? data.teams[0]!.key : undefined);
  const team = data.teams.find((t) => t.key === key);
  if (!team) throw new Error(key ? `No team ${key} in Linear` : "Which team? Pass --team KEY");
  const existing = await findProject(team.key, typed);
  const name = existing?.name ?? titled(typed);
  if (configuredProjects().some((p) => p.team === team.key && p.project === name)) throw new Error(`${name} is already in alto`);

  const pick: Pick = recommend(data).find((p) => p.team === team.key && p.project === name) ?? { team: team.key, teamName: team.name, project: name, open: 0, done: 0, started: 0, repos: [] };
  const found = o.folder ? undefined : suggestRepo(pick, await findPlaces([pick]));
  // Only a folder with the project's exact name, or the clone its PRs came from: there's no screen to correct a guess on.
  const sure = found && (found.source === "PR links" || slugOf(basename(found.path)) === slugOf(name));
  const folder = cleanPath(o.folder ?? (sure ? found.path : newProjectFolder(name)));
  const base = planFolder(folder);
  if (base.kind === "invalid") throw new Error(`Can't create ${folder}: use a full path in a folder that exists`);
  const github = base.kind === "create" && !o["no-github"];
  const remote = github ? await myRepo(basename(folder)) : undefined;

  const creates = [
    !existing && `a Linear project in ${team.name}`,
    base.kind === "create" && (remote ? `${folder}, cloned from ${remote}` : folder),
    github && !remote && `a private GitHub repo, ${basename(folder)}`,
  ].filter((x) => typeof x === "string");
  if (creates.length && !(await confirm(ctx, `${name} will create ${creates.join("; ")}. Go ahead?`))) return { text: "Canceled", failed: true };
  const { entry } = await addNewProject({ pick, isNew: !existing, repo: folder, session: o.session ?? name, github }, (m) => void (o.json || console.error(m)));
  return { text: `Added ${entry.team} / ${name} · ${entry.repo} · session ${entry.session}`, data: { project: entry, created: creates } };
}

const VERBS: Record<Verb, (ctx: Ctx) => Promise<Out>> = {
  agents: agentsVerb,
  ls: lsVerb,
  send: sendVerb,
  launch: launchVerb,
  pause: pauseVerb,
  resume: resumeVerb,
  close: closeVerb,
  merge: mergeVerb,
  tail: tailVerb,
  file: fileVerb,
  comment: commentVerb,
  edit: editVerb,
  captain: captainVerb,
  questions: questionsVerb,
  answer: answerVerb,
  reviews: reviewsVerb,
  review: reviewVerb,
  new: newVerb,
  project: projectVerb,
};

export const isHeadless = (verb: string | undefined): verb is Verb => HEADLESS.includes(verb as Verb);

export async function runHeadless(verb: Verb, argv: string[]) {
  const json = argv.includes("--json");
  try {
    const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
    const opts: Opts = { json: false, yes: false, bg: false, split: false, ...values };
    const out = await VERBS[verb]({ opts, args: positionals, config: loadConfig() });
    if (out.failed) process.exitCode = 1;
    console.log(json ? JSON.stringify({ ok: !out.failed, ...out.data, ...(out.failed && { error: out.text }) }) : out.text);
  } catch (e) {
    process.exitCode = 1;
    const error = (e as Error).message;
    if (json) console.log(JSON.stringify({ ok: false, error }));
    else console.error(error);
  }
}
