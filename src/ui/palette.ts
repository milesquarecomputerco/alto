import { execFileSync } from "node:child_process";

type Rgb = [number, number, number];

// Asks the terminal for its foreground, background and ANSI gray (color 8), then for its device attributes, which
// every terminal answers, so the read stops as soon as the replies are in. Each read waits at most 0.3s.
const QUERY = String.raw`
exec 3>&1 </dev/tty >/dev/tty 2>/dev/null || exit 0
saved=$(stty -g) || exit 0
trap 'stty "$saved"' EXIT
stty raw -echo min 0 time 3
printf '\033]10;?\033\\\033]11;?\033\\\033]4;8;?\033\\\033[c'
reply=
while chunk=$(dd bs=512 count=1 2>/dev/null) && [ -n "$chunk" ]; do
  reply="$reply$chunk"
  case "$reply" in *'[?'*c) break ;; esac
done
printf '%s' "$reply" >&3
`;

function query(): string {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return "";
  try {
    return execFileSync("/bin/sh", ["-c", QUERY], { stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }).toString("latin1");
  } catch {
    return "";
  }
}

function color(reply: string, osc: string): Rgb | undefined {
  const m = reply.match(new RegExp(`\\]${osc.replace(";", "\\;")};rgb:([0-9a-f]+)/([0-9a-f]+)/([0-9a-f]+)`, "i"));
  if (!m) return undefined;
  return [m[1]!, m[2]!, m[3]!].map((h) => Math.round((parseInt(h, 16) / (16 ** h.length - 1)) * 255)) as Rgb;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => Math.round(v + (b[i]! - v) * t)) as Rgb;
const hex = (c: Rgb) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/**
 * Secondary text and the selection bar, fitted to the terminal's theme. Some themes make ANSI gray the background
 * color (Solarized dark), which hides "gray" text, and a fixed selection color can clash with the background. Falls
 * back to gray and alto's own bar when the terminal doesn't say.
 */
export function terminalPalette(): { muted: string; selectedBg?: string } {
  const reply = query();
  const fg = color(reply, "10");
  const bg = color(reply, "11");
  if (!fg || !bg) return { muted: "gray" };
  const bar = mix(bg, fg, 0.12);
  const gray = color(reply, "4;8");
  const grayReadable = gray && contrast(gray, bg) >= 3 && contrast(gray, bar) >= 2.5;
  return { muted: grayReadable ? "gray" : hex(mix(fg, bg, 0.3)), selectedBg: hex(bar) };
}
