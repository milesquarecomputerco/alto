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
  // Ink restores the terminal on a signal only once it's running: until then, do it here.
  const onSignal = (signal: NodeJS.Signals) => {
    stdin.setRawMode(false);
    process.kill(process.pid, signal);
  };
  process.once("SIGINT", onSignal).once("SIGTERM", onSignal);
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
  process.off("SIGINT", onSignal).off("SIGTERM", onSignal);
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

const ALTO_BAR: Rgb = [0x2a, 0x31, 0x42];

/**
 * Secondary text and the selection bar, fitted to the terminal's theme only where alto's defaults fail. Some themes
 * make ANSI gray the background color, which hides "gray" text; on a light theme alto's dark bar sits
 * under dark text. Everywhere else, and when the terminal doesn't say, alto looks as it always has.
 */
function paletteFrom(reply: string): Palette {
  const fg = color(reply, "10");
  const bg = color(reply, "11");
  if (!fg || !bg) return { muted: "gray" };
  const light = luminance(bg) > luminance(fg);
  const bar = light ? mix(bg, fg, 0.12) : ALTO_BAR;
  const selectedBg = light ? hex(bar) : undefined;
  const gray = color(reply, "4;8");
  // Gray is wrong when it vanishes (Solarized dark) or outweighs the text it's meant to sit under (Solarized light).
  if (!gray || (contrast(gray, bg) >= 1.5 && contrast(gray, bg) <= contrast(fg, bg))) return { muted: "gray", selectedBg };
  // The dimmest shade between background and foreground that still reads, on the background and on the bar.
  let t = 0;
  while (t < 1 && (contrast(mix(bg, fg, t), bg) < 3 || contrast(mix(bg, fg, t), bar) < 2.5)) t += 0.05;
  return { muted: hex(mix(bg, fg, Math.min(t, 1))), selectedBg };
}

/** What detectTerminalPalette found; gray and alto's bar until it has run, or when the terminal didn't answer. */
export const terminalPalette = () => detected;
