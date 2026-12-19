import { Box, Text } from "ink";
import { accent, selectedBg, selectedFg, muted } from "./theme.tsx";

/** Note being written in the `n` panel; `caret` is an index into `text`. */
export type Draft = { text: string; caret: number };

export const emptyDraft: Draft = { text: "", caret: 0 };

/** Readline-style edits. Returns null when the key isn't an edit. */
export function editDraft(d: Draft, input: string, key: { leftArrow: boolean; rightArrow: boolean; home: boolean; end: boolean; backspace: boolean; delete: boolean; ctrl: boolean; meta: boolean }): Draft | null {
  const { text, caret } = d;
  const wordStart = () => text.slice(0, caret).search(/\S+\s*$/);
  if (key.leftArrow) return { text, caret: key.meta ? Math.max(0, wordStart()) : Math.max(0, caret - 1) };
  if (key.rightArrow) {
    const next = key.meta ? caret + (text.slice(caret).match(/^\s*\S+/)?.[0].length ?? 0) : caret + 1;
    return { text, caret: Math.min(text.length, next) };
  }
  if (key.home || (key.ctrl && input === "a")) return { text, caret: 0 };
  if (key.end || (key.ctrl && input === "e")) return { text, caret: text.length };
  if (key.ctrl && input === "u") return { text: text.slice(caret), caret: 0 };
  if (key.ctrl && input === "k") return { text: text.slice(0, caret), caret };
  // Option+backspace arrives as meta+backspace; ctrl+w is the readline spelling.
  if ((key.ctrl && input === "w") || (key.meta && (key.backspace || key.delete))) {
    const s = Math.max(0, wordStart());
    return { text: text.slice(0, s) + text.slice(caret), caret: s };
  }
  // Most terminals send backspace as DEL, which Ink reports as `delete`.
  if (key.backspace || key.delete) return caret ? { text: text.slice(0, caret - 1) + text.slice(caret), caret: caret - 1 } : d;
  if (input && !key.ctrl && !key.meta) {
    // Pasted newlines become spaces: the note is one paragraph for the model.
    const s = input.replace(/\r?\n/g, " ");
    return { text: text.slice(0, caret) + s + text.slice(caret), caret: caret + s.length };
  }
  return null;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/** Most projects the `@` menu lists. */
export const MENTION_MAX = 8;

/** The `@query` just before the caret: where it starts and the projects it matches (spaces ignored, so `@webapp` matches "Web App"). */
export function mentionAt(d: Draft, projects: string[]) {
  const m = d.text.slice(0, d.caret).match(/(^|\s)@(\S*)$/);
  if (!m) return null;
  const q = norm(m[2]!);
  return { at: d.caret - m[2]!.length - 1, matches: projects.filter((p) => norm(p).includes(q)).slice(0, MENTION_MAX) };
}

/** Drops the `@query` (from `at` to the caret) from the note once it's been picked. */
export function dropMention(d: Draft, at: number): Draft {
  const head = d.text.slice(0, at).replace(/\s+$/, "");
  const tail = d.text.slice(d.caret).replace(/^\s+/, "");
  const gap = head && tail ? " " : "";
  return { text: head + gap + tail, caret: head.length + gap.length };
}

/**
 * Feedback about alto (`f`): where it goes, locked, and the context sent with it. `endpoint`: sent there (alto's maintainer
 * by default) instead of filed in `target` with your own Linear.
 */
export type FeedbackDraft = { target: string; endpoint?: string; context: [string, string][] };

/**
 * `start`: launch the new issues in the background once filed (`tab` flips it). `cursor`: highlighted row in the `@` menu.
 * `feedback`: the Feedback variant, with its target locked and no `@` menu or start toggle.
 */
export function CaptureModal({ draft, target, projects, cursor, start, width, feedback }: { draft: Draft; target: string | null; projects: string[]; cursor: number; start: boolean; width: number; feedback?: FeedbackDraft }) {
  const { text, caret } = draft;
  const mention = feedback ? null : mentionAt(draft, projects);
  const into = feedback?.target ?? target;
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} width={width}>
      <Box>
        <Text bold color={accent}>
          {feedback ? "Feedback" : "New issue"}
        </Text>
        <Box flexGrow={1} />
        {into ? (
          <Text>
            <Text dimColor>{feedback?.endpoint ? "to " : "in "}</Text>
            <Text bold color={accent}>
              {into}
            </Text>
          </Text>
        ) : (
          <Text dimColor>project: auto</Text>
        )}
      </Box>
      <Box marginY={1} minHeight={3} flexDirection="column">
        {text ? (
          <Text wrap="wrap">
            {text.slice(0, caret)}
            <Text inverse>{text[caret] ?? " "}</Text>
            {text.slice(caret + 1)}
          </Text>
        ) : (
          <Text>
            <Text inverse> </Text>
            <Text dimColor>
              {feedback
                ? "What's wrong with alto, or what would make it better? Drag in screenshots."
                : "What needs doing? Type @ to file it in a project. Several things become several issues."}
            </Text>
          </Text>
        )}
        {mention && (
          <Box flexDirection="column" marginTop={1}>
            {mention.matches.length ? (
              mention.matches.map((p, i) => (
                <Text key={p} backgroundColor={i === cursor ? selectedBg : undefined} color={i === cursor ? selectedFg : muted}>
                  {i === cursor ? " › " : "   "}
                  {p}{" "}
                </Text>
              ))
            ) : (
              <Text dimColor>   No project matches</Text>
            )}
          </Box>
        )}
      </Box>
      {feedback ? (
        <Text dimColor wrap="truncate-end">
          Sent with: {feedback.context.map(([k, v]) => `${k} ${v}`).join(" · ")}
        </Text>
      ) : (
        <Text color={start ? "green" : muted}>{start ? "◉" : "○"} Start work once filed</Text>
      )}
      <Text dimColor>
        {feedback
          ? "enter send · esc cancel"
          : mention?.matches.length
          ? "tab/enter pick · ↑↓ move · keep typing to filter"
          : `enter ${start ? "file + start" : "file"} · tab ${start ? "don't start" : "also start"} · @ project · esc cancel`}
      </Text>
    </Box>
  );
}
