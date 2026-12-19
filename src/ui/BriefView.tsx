import { Box, Text } from "ink";
import { accent, muted } from "./theme.tsx";

type Line = { text: string; style: "h1" | "h2" | "h3" | "body" | "dek" | "blank"; indent: number };

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out.length ? out : [""];
}

/** Markdown-lite → wrapped display lines: headings, a dek under the title, bullets with hanging indent. */
export function briefLines(md: string, width: number): Line[] {
  const w = Math.min(width, 88); // a readable measure, not the full terminal
  const lines: Line[] = [];
  let afterH1 = false;
  for (const raw of md.replace(/<!--.*?-->/gs, "").trim().split("\n")) {
    const t = raw.trim().replace(/\*\*(.+?)\*\*/g, "$1");
    if (!t) {
      if (lines.at(-1)?.style !== "blank") lines.push({ text: "", style: "blank", indent: 0 });
      continue;
    }
    if (t.startsWith("# ")) {
      lines.push({ text: t.slice(2), style: "h1", indent: 0 });
      afterH1 = true;
      continue;
    }
    if (t.startsWith("## ")) {
      if (lines.at(-1)?.style !== "blank") lines.push({ text: "", style: "blank", indent: 0 });
      lines.push({ text: t.slice(3).toUpperCase(), style: "h2", indent: 0 });
      continue;
    }
    if (t.startsWith("### ")) {
      if (lines.at(-1)?.style !== "blank") lines.push({ text: "", style: "blank", indent: 0 });
      lines.push({ text: t.slice(4), style: "h3", indent: 0 });
      continue;
    }
    const bullet = /^[-*] /.test(t);
    const body = bullet ? t.slice(2) : t;
    wrap(body, w - (bullet ? 2 : 0)).forEach((piece, i) =>
      lines.push({ text: bullet ? (i === 0 ? `• ${piece}` : `  ${piece}`) : piece, style: afterH1 ? "dek" : "body", indent: 0 }),
    );
    afterH1 = false;
  }
  return lines;
}

/** Issue IDs and PR refs are dimmed: they're references to click, the words carry the meaning. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\b[A-Z]{2,5}-\d+\b|\b[\w.-]+#\d+\b)/);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <Text key={i} dimColor>
            {p}
          </Text>
        ) : (
          <Text key={i}>{p}</Text>
        ),
      )}
    </>
  );
}

type Props = { lines: Line[]; offset: number; height: number; status: string };

export function BriefView({ lines, offset, height, status }: Props) {
  if (!lines.length) return <Text dimColor>  {status}</Text>;
  return (
    <Box flexDirection="column" height={height} paddingLeft={2}>
      {lines.slice(offset, offset + height).map((l, i) =>
        l.style === "h1" ? (
          <Text key={i} bold color={accent}>
            {l.text}
          </Text>
        ) : l.style === "h2" ? (
          <Text key={i} bold color={muted}>
            {l.text}
          </Text>
        ) : l.style === "h3" ? (
          <Text key={i} bold>
            {l.text}
          </Text>
        ) : l.style === "dek" ? (
          <Text key={i} italic dimColor>
            {l.text}
          </Text>
        ) : (
          <Text key={i}>{l.style === "blank" ? " " : <Inline text={l.text} />}</Text>
        ),
      )}
    </Box>
  );
}
