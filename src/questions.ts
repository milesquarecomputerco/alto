import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./config.ts";

/**
 * Agents' `AskUserQuestion` prompts, handed to the captain. A PermissionRequest hook on each agent (questionHook)
 * writes the question here and waits; `alto answer` leaves the answer beside it, and the hook gives it to Claude. The
 * prompt stays open in the agent's tab meanwhile, and the first answer wins.
 */

type Question = { question: string; header?: string; multiSelect?: boolean; options?: { label: string; description?: string }[] };
type ToolInput = { questions: Question[] };
export type Pending = {
  /** The issue and a random suffix, so an answer can't reach a later question from the same agent */
  id: string;
  issue: string;
  askedAt: string;
  /** The hook process holding the question; one whose hook is gone is dropped */
  pid: number;
  questions: Question[];
};

const DIR = join(STATE_DIR, "questions");
const questionFile = (id: string) => join(DIR, `${id}.json`);
const answerFile = (id: string) => join(DIR, `${id}.answer`);
/** Marks a question `alto questions --wait` has already reported. */
const seenFile = (id: string) => join(DIR, `${id}.seen`);

/** A question that closed without the captain, kept briefly so the captain's copy can close too, even one it opens just after. */
const closedFile = (id: string) => join(DIR, `${id}.closed`);
const CLOSED_KEPT_MS = 5 * 60_000;

const POLL_MS = 300;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Temp file + rename: a reader never sees a half-written file. */
function writeJson(file: string, value: unknown) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, file);
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

function drop(id: string, answered = false) {
  if (answered) rmSync(questionFile(id), { force: true });
  else {
    try {
      renameSync(questionFile(id), closedFile(id));
    } catch {
      // Already dropped, by the hook or another reader.
    }
  }
  rmSync(seenFile(id), { force: true });
}

/** Questions that closed in the last few minutes without the captain's answer. Deletes older ones. */
function recentlyClosed(): Pending[] {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR).filter((f) => f.endsWith(".closed")).flatMap((f) => {
    const file = join(DIR, f);
    const q = readJson<Pending>(file);
    if (q && Date.now() - (statSync(file, { throwIfNoEntry: false })?.ctimeMs ?? 0) < CLOSED_KEPT_MS) return q;
    rmSync(file, { force: true });
    return [];
  });
}

/** Open questions, oldest first. Removes those whose hook died without cleaning up. */
export function pendingQuestions(): Pending[] {
  if (!existsSync(DIR)) return [];
  const all = readdirSync(DIR).filter((f) => f.endsWith(".json")).flatMap((f) => readJson<Pending>(join(DIR, f)) ?? []);
  return all.filter((q) => isAlive(q.pid) || drop(q.id)).sort((a, b) => a.askedAt.localeCompare(b.askedAt));
}

/** Resolves once there's an open question no earlier wait reported. */
export async function waitForQuestion(): Promise<Pending[]> {
  for (;;) {
    const fresh = pendingQuestions().filter((q) => !existsSync(seenFile(q.id)));
    if (fresh.length) {
      for (const q of fresh) writeFileSync(seenFile(q.id), "");
      return fresh;
    }
    await sleep(POLL_MS);
  }
}

/** Hands one answer per question to the agent's hook, and returns once the hook has taken them. */
export async function answerQuestion(id: string, answers: string[]): Promise<Pending> {
  const q = pendingQuestions().find((p) => p.id.toLowerCase() === id.toLowerCase());
  if (!q) throw new Error(`${id} isn't waiting for an answer: it was answered in the agent's tab, or the agent closed`);
  if (answers.length !== q.questions.length || answers.some((a) => !a.trim())) {
    throw new Error(`${q.id} needs ${q.questions.length} answer${q.questions.length === 1 ? "" : "s"}, one argument each, in order: ${q.questions.map((x) => x.question).join(" / ")}`);
  }
  const file = answerFile(q.id);
  writeJson(file, Object.fromEntries(q.questions.map((x, i) => [x.question, answers[i]!.trim()])));
  // The hook removes the answer first, then the question. A question that goes with its answer still here was answered in the tab.
  for (const end = Date.now() + 10_000; existsSync(questionFile(q.id)) && Date.now() < end; ) await sleep(50);
  if (!existsSync(file)) return q;
  const answered = !existsSync(questionFile(q.id));
  rmSync(file, { force: true });
  throw new Error(answered ? `${q.id} was already answered in the agent's tab; this answer wasn't used` : `${q.id}'s agent didn't take the answer; answer it in its tab`);
}

/**
 * How many times the transcript shows these exact questions resolved (answered or cancelled). The hook isn't told
 * when its prompt closes, and its input has no tool use ID, so it watches this count go up.
 */
export function resolvedCount(jsonl: string, questions: Question[]): number {
  const key = JSON.stringify(questions.map((q) => q.question));
  const asked = new Set<string>();
  let n = 0;
  for (const line of jsonl.split("\n")) {
    if (!line.includes('"AskUserQuestion"') && !line.includes('"tool_result"')) continue;
    let content: unknown;
    try {
      content = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content;
    } catch {
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const b of content as { type: string; id?: string; name?: string; tool_use_id?: string; input?: Partial<ToolInput> }[]) {
      if (b.type === "tool_use" && b.name === "AskUserQuestion" && Array.isArray(b.input?.questions) && JSON.stringify(b.input.questions.map((q) => q.question)) === key) asked.add(b.id!);
      else if (b.type === "tool_result" && asked.delete(b.tool_use_id!)) n++;
    }
  }
  return n;
}

const decide = (decision: object) => console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));

/**
 * `alto question-hook <claude pid>`: the PermissionRequest hook for AskUserQuestion. Printing nothing leaves the
 * prompt to the tab.
 */
export async function questionHook(claudePid: number, captain: boolean): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const { tool_input: input, transcript_path: transcript } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { tool_input?: ToolInput; transcript_path?: string };
  if (!input?.questions?.length) return;

  const size = () => (transcript ? (statSync(transcript, { throwIfNoEntry: false })?.size ?? 0) : 0);
  const resolved = () => (size() ? resolvedCount(readFileSync(transcript!, "utf8"), input.questions) : 0);
  let read = size();
  const before = resolved();
  /** The prompt is gone: resolved in the tab, or Claude exited. Reads the transcript only when it has grown. */
  const closed = () => {
    if (!isAlive(claudePid)) return true;
    const now = size();
    if (now === read) return false;
    read = now;
    return resolved() > before;
  };

  if (captain) return captainHook(input, closed);
  const issue = process.env.ALTO_ISSUE?.toUpperCase();
  if (!issue) return;

  mkdirSync(DIR, { recursive: true });
  recentlyClosed();
  const id = `${issue}.${randomBytes(2).toString("hex")}`;
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.on(signal, () => {
      drop(id);
      process.exit(0);
    });
  }
  const pending: Pending = { id, issue, askedAt: new Date().toISOString(), pid: process.pid, questions: input.questions };
  writeJson(questionFile(id), pending);
  try {
    while (!closed()) {
      const answers = readJson<Record<string, string>>(answerFile(id));
      if (answers) {
        decide({ behavior: "allow", updatedInput: { ...input, answers } });
        rmSync(answerFile(id), { force: true });
        return drop(id, true);
      }
      await sleep(POLL_MS);
    }
  } finally {
    drop(id);
  }
}

/**
 * On the captain itself: closes its copy of a question that was answered in the agent's tab, so a stale prompt doesn't
 * hold up the next one. The captain starts each relayed question with the issue ID.
 */
async function captainHook(input: ToolInput, closed: () => boolean): Promise<void> {
  const text = input.questions[0]!.question;
  const issue = text.match(/^\W*([A-Z][A-Z0-9]*-\d+)/i)?.[1]?.toUpperCase();
  const mine = (q: Pending) => q.issue === issue && text.includes(q.questions[0]!.question);
  const copied = pendingQuestions().find(mine) ?? recentlyClosed().find(mine);
  if (!copied) return;
  while (!closed()) {
    if (!pendingQuestions().some((q) => q.id === copied.id)) {
      return decide({ behavior: "deny", message: `${copied.id} is closed: it was answered in the agent's tab, or the agent closed. Drop it and move on.` });
    }
    await sleep(POLL_MS);
  }
}
