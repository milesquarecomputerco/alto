type Rgb = [number, number, number];
type Palette = { muted: string; selectedBg?: string };

// Foreground, background and ANSI gray (color 8), then device attributes (DA1), which every terminal answers, and
// answers last: once its reply is in, so are the others.
const QUERY = "\x1b]10;?\x1b\\\x1b]11;?\x1b\\\x1b]4;8;?\x1b\\\x1b[c";
const DA1 = /\x1b\[\?[\d;]*c/;
const REPLIES = /\x1b\](?:10|11|4;8);[^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[\?[\d;]*c/g;
// Only a terminal that answers nothing waits this long.
const TIMEOUT_MS = 500;

let detected: Palette = { muted: "gray" };

/**
 * Asks the terminal for its colors, before Ink starts reading input. Keys typed meanwhile go back on stdin for Ink.
 * Only the TUI calls it: a command that prints and exits would leave a late reply for the shell to read.
 */
export function detectTerminalPalette() {
  return (detecting ??= detect());
}
let detecting: Promise<void> | undefined;

async function detect() {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) return;
  stdin.setRawMode(true);
  const reply = await new Promise<string>((resolve) => {
    let got = "";
    const done = () => {
      clearTimeout(timer);
      stdin.off("readable", onReadable);
      resolve(got);
    };
    // Read the way Ink does: a "data" listener would leave stdin flowing, then paused, and Ink would never hear a key.
    const onReadable = () => {
      let d: Buffer | null;
      while ((d = stdin.read()) !== null) got += d.toString("latin1");
      if (DA1.test(got)) done();
    };
    const timer = setTimeout(done, TIMEOUT_MS);
    stdin.on("readable", onReadable);
    stdout.write(QUERY);
  });
  stdin.setRawMode(false);
  const typed = reply.replace(REPLIES, "");
  if (typed) stdin.unshift(Buffer.from(typed, "latin1"));
  detected = paletteFrom(reply);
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
function paletteFrom(reply: string): Palette {
  const fg = color(reply, "10");
  const bg = color(reply, "11");
  if (!fg || !bg) return { muted: "gray" };
  const bar = mix(bg, fg, 0.12);
  const gray = color(reply, "4;8");
  const grayReadable = gray && contrast(gray, bg) >= 3 && contrast(gray, bar) >= 2.5;
  if (grayReadable) return { muted: "gray", selectedBg: hex(bar) };
  // As dim as stays readable: start 30% of the way to the background, and step back toward the foreground.
  let t = 0.3;
  while (t > 0 && contrast(mix(fg, bg, t), bg) < 3) t -= 0.05;
  return { muted: hex(mix(fg, bg, Math.max(t, 0))), selectedBg: hex(bar) };
}

/** What detectTerminalPalette found; gray and no bar until it has run, or when the terminal didn't answer. */
export const terminalPalette = () => detected;
