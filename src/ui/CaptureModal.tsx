import { Box, Text } from "ink";
import { accent } from "./theme.tsx";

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

/** `start`: launch the new issues in the background once filed (`tab` flips it). */
export function CaptureModal({ draft, target, targets, start, width }: { draft: Draft; target: string | null; targets: (string | null)[]; start: boolean; width: number }) {
  const { text, caret } = draft;
  const i = targets.indexOf(target);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} width={width}>
      <Box>
        <Text bold color={accent}>
          New issue
        </Text>
        <Box flexGrow={1} />
        <Text dimColor>{i + 1}/{targets.length} </Text>
        <Text>
          <Text dimColor>↑ </Text>
          <Text color={target ? "white" : "gray"}>{target ?? "auto: infer project"}</Text>
          <Text dimColor> ↓</Text>
        </Text>
      </Box>
      <Box marginY={1} minHeight={3}>
        {text ? (
          <Text wrap="wrap">
            {text.slice(0, caret)}
            <Text inverse>{text[caret] ?? " "}</Text>
            {text.slice(caret + 1)}
          </Text>
        ) : (
          <Text>
            <Text inverse> </Text>
            <Text dimColor>What needs doing? Several things become several issues.</Text>
          </Text>
        )}
      </Box>
      <Text>
        <Text color={start ? "green" : "gray"}>{start ? "◉" : "○"} Start work once filed</Text>
        {start && <Text dimColor>  agent opens in a background tab; sub-issues aren't started</Text>}
      </Text>
      <Text dimColor>Claude picks title, team and label, and skips duplicates. Runs in the background.</Text>
      <Text dimColor>enter {start ? "file + start" : "file"} · tab {start ? "don't start" : "also start"} · ↑↓ project · esc cancel</Text>
    </Box>
  );
}
