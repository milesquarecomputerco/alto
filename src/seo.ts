import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import type { Config } from "./config.ts";

/** The claude-seo plugin's Search Console helper (what /seo-monthly-review uses); it owns auth via ~/.config/claude-seo/. */
function gscScript(): string | undefined {
  const root = join(homedir(), ".claude", "plugins", "cache", "agricidaniel-seo", "claude-seo");
  try {
    const newest = readdirSync(root).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
    return newest && join(root, newest, "scripts", "gsc_query.py");
  } catch {
    return undefined;
  }
}

// The script needs google-api-python-client, which may only be installed for one of these.
const PYTHONS = ["python3", "python3.13", "python3.12", "python3.11"];

type Day = { date: string; clicks: number; impressions: number };

async function dailyRows(property: string, days: number): Promise<Day[]> {
  const script = gscScript();
  if (!script) throw new Error("claude-seo plugin not installed");
  let last = "";
  for (const py of PYTHONS) {
    const r = await execa(py, [script, "query", "--property", property, "--dimensions", "date", "--days", String(days), "--json"], { reject: false, timeout: 60_000 });
    if (r.exitCode === 0) return (JSON.parse(r.stdout) as { rows: Day[] }).rows;
    last = String(r.stderr || r.stdout).split("\n")[0] ?? "";
    if (!/google-api-python-client required|ENOENT|not found/i.test(last + (r.code ?? ""))) break;
  }
  throw new Error(`Search Console: ${last}`);
}

const perDay = (rows: Day[], key: "clicks" | "impressions") => (rows.length ? rows.reduce((n, r) => n + r[key], 0) / rows.length : 0);
const pct = (now: number, before: number) => (before ? `${now >= before ? "+" : ""}${Math.round(((now - before) / before) * 100)}%` : "n/a");
const short = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Search Console trend as plain facts: recent windows vs the ones before, weekly clicks/day, best day. */
export async function seoFacts(property: string): Promise<string[]> {
  const rows = await dailyRows(property, 90);
  if (rows.length < 14) return [];
  const compare = (n: number) => {
    const now = rows.slice(-n);
    const before = rows.slice(-2 * n, -n);
    const c = perDay(now, "clicks");
    const pc = perDay(before, "clicks");
    return `last ${n}d ${c.toFixed(0)} clicks/day vs ${pc.toFixed(0)} the ${n}d before (${pct(c, pc)}), impressions ${pct(perDay(now, "impressions"), perDay(before, "impressions"))}`;
  };
  const weeks: string[] = [];
  for (let end = rows.length; end - 7 >= 0 && weeks.length < 8; end -= 7) {
    const w = rows.slice(end - 7, end);
    weeks.unshift(`${short(w[0]!.date)} ${perDay(w, "clicks").toFixed(0)}`);
  }
  const best = rows.reduce((a, b) => (b.clicks > a.clicks ? b : a));
  return [
    `- Search traffic (Google Search Console ${property}, through ${short(rows.at(-1)!.date)}; data lags 2-3 days):`,
    `  ${compare(7)}`,
    `  ${compare(28)}`,
    `  weekly clicks/day: ${weeks.join(", ")}`,
    `  best day in the last 90: ${best.clicks} clicks on ${short(best.date)}`,
  ];
}

/** Search facts per project session; a failure for one project is reported in its facts, not thrown. */
export async function fetchSeo(config: Config): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  await Promise.all(
    config.projects
      .filter((p) => p.gscProperty)
      .map(async (p) => {
        try {
          out.set(p.session, await seoFacts(p.gscProperty!));
        } catch (e) {
          out.set(p.session, [`- Search traffic: unavailable (${(e as Error).message})`]);
        }
      }),
  );
  return out;
}
