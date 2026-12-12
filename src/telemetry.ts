import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG_PATH, STATE_DIR } from "./config.ts";
import { currentVersion } from "./update.ts";

/**
 * Anonymous usage telemetry, on by default like Next.js: at most one "launched" event a day with a random install ID,
 * the version and the OS. Sent in the background with a short timeout; failures are ignored. Fields: README#telemetry.
 * The endpoint (adam-portfolio, `app/api/alto/telemetry/`) stores no IP addresses.
 */

export const TELEMETRY_URL = process.env.ALTO_TELEMETRY_URL || "https://www.usealto.dev/api/telemetry";
export const TELEMETRY_DOCS = "https://github.com/milesquarecomputerco/alto#telemetry";

/** The choice and the ID: beside config.json, not in it, since config.json is often a symlink into a dotfiles repo. */
const FILE = join(dirname(CONFIG_PATH), "telemetry.json");
/** The last day an event went out. */
const SENT = join(STATE_DIR, "telemetry-sent.json");

type Settings = { enabled: boolean; installId: string; notifiedAt?: string };

const readJson = <T>(path: string): Partial<T> => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
};

const writeJson = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
};

/** The stored settings; the first call makes the install ID. */
export function settings(): Settings {
  const s = readJson<Settings>(FILE);
  if (typeof s.installId === "string" && typeof s.enabled === "boolean") return s as Settings;
  const next: Settings = { ...s, enabled: s.enabled ?? true, installId: typeof s.installId === "string" ? s.installId : randomUUID() };
  writeJson(FILE, next);
  return next;
}

const save = (patch: Partial<Settings>) => writeJson(FILE, { ...settings(), ...patch });

export const setEnabled = (enabled: boolean) => save({ enabled });

const truthy = (v?: string) => !!v && v !== "0" && v.toLowerCase() !== "false";

/** The environment variable that turns telemetry off, if one is set. */
export function envOff(): string | undefined {
  if (truthy(process.env.DO_NOT_TRACK)) return "DO_NOT_TRACK";
  if (truthy(process.env.ALTO_TELEMETRY_DISABLED)) return "ALTO_TELEMETRY_DISABLED";
  if (process.env.CI) return "CI";
}

export const isEnabled = () => !envOff() && settings().enabled;

/** The first-run notice's lines, or undefined once it has been shown (or telemetry is off). Showing it marks it seen. */
export function takeNotice(): string[] | undefined {
  if (!isEnabled() || settings().notifiedAt) return undefined;
  save({ notifiedAt: new Date().toISOString() });
  return ["alto sends anonymous usage data once a day (random install ID, version, OS). Turn it off: alto telemetry disable", `What's sent: ${TELEMETRY_DOCS}`];
}

const today = () => new Date().toLocaleDateString("sv"); // YYYY-MM-DD, local

/** Sends today's "launched" event in the background unless one went out today. Never throws or waits. */
export function sendLaunched() {
  try {
    if (!isEnabled() || readJson<{ day: string }>(SENT).day === today()) return;
    const { installId } = settings();
    const body = { installId, event: "launched", version: currentVersion(), os: process.platform };
    void fetch(TELEMETRY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    })
      .then((res) => res.ok && writeJson(SENT, { day: today() }))
      .catch(() => {});
  } catch {
    // An unreadable or unwritable file never stops alto.
  }
}

/** `alto telemetry [status|enable|disable]`. */
export function telemetryCommand(arg = "status") {
  if (arg === "enable" || arg === "disable") setEnabled(arg === "enable");
  else if (arg !== "status") {
    process.exitCode = 1;
    return console.error("Usage: alto telemetry [status|enable|disable]");
  }
  const s = settings();
  const env = envOff();
  console.log(`Telemetry is ${s.enabled && !env ? "on" : "off"}${env && s.enabled ? ` (${env} is set)` : ""}.`);
  console.log(`Install ID: ${s.installId}`);
  console.log(`What's sent: ${TELEMETRY_DOCS}`);
}
