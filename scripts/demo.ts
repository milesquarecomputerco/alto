// Seeds and resets the demos used to record the alto walkthrough (docs/demo-video.md): Kettle & Comet, a coffee
// subscription site, and Lull, a SwiftUI screen time app. Each is a Linear project in one team, with its own repo.
//
//   npm run demo -- setup [demo]       first time: demo repo + GitHub remote, Linear project, config row, issues
//   npm run demo -- reset [demo]       before each take: cancel leftover issues, close PRs, rewind main, reseed
//   npm run demo -- serve [demo]       during a take: the site on its port, the app in the simulator, both reloading as PRs merge
//   npm run demo -- site <dir> [demo]  write each seed to <dir>/<demo>, to check changes without a reset
//   npm run demo -- teardown [demo]    cancel demo issues and drop the config row (repo and project are kept)
//
// [demo] is coffee or screentime; leave it out for both. Env: DEMO_TEAM (default DEMO), DEMO_SIMULATOR (a simulator's
// name or UDID for Lull; default "Alto Demo", created if missing).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { basename, dirname, extname, join, normalize } from "node:path";
import { LinearClient } from "@linear/sdk";
import { CONFIG_PATH, expandHome } from "../src/config.ts";

const envFile = join(dirname(CONFIG_PATH), ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const TEAM = process.env.DEMO_TEAM ?? "DEMO";
const SEED_TAG = "demo-seed";

type Seed = { title: string; description: string; label?: string; backlog?: boolean; children?: Seed[] };
type Demo = {
  key: string;
  /** Linear project, also the session name and the seed commit's message */
  project: string;
  /** As written in config.json */
  repo: string;
  /** Seed in scripts/demo */
  site: string;
  /** A static site served on `port`, or an iOS app (Xcode scheme `scheme`) run in the simulator */
  run: { kind: "web"; port: number } | { kind: "ios"; scheme: string; bundleId: string };
  seeds: Seed[];
};

/*
 * Each demo starts finished (scripts/demo/<site>). Issues are features to add and bugs planted in it to fix,
 * each in its own file so agents can work in parallel. Kettle & Comet has one more bug, the header's Subscribe
 * link pointing at #pricng, that isn't seeded: it's filed live with quick capture in the video.
 * Order matters: Linear lists newest first within a status, so the first issue on screen is created last.
 */
const COFFEE: Seed[] = [
  { title: "Translate the site to Spanish", description: "A language switch in the header with a Spanish version of every section.", label: "Feature", backlog: true },
  { title: "Add gift subscriptions", description: "Let people buy 3 or 6 months of deliveries for someone else.", label: "Feature", backlog: true },
  { title: "Add a newsletter signup above the footer", description: "An email field and a button. No backend yet: show a short thank-you line on submit.", label: "Feature" },
  { title: "Show the price per bag under the total", description: "Under the price in Pricing, e.g. \"$16 per 250g bag\". It should update with the size.", label: "Feature" },
  { title: "Show the next roast date in the hero", description: "Under the roast caption: \"Next roast Monday, Dec 1\". Roasts are every other Monday.", label: "Feature" },
  { title: "Fix the squashed logo", description: "The logo should be a round dot. In the header and footer it's squashed into an oval.", label: "Bug" },
  { title: "Fix the 1kg plan showing the Duo price", description: "Picking \"One 1kg bag\" in Pricing shows $32. It should be $60.", label: "Bug" },
  { title: "Fix Night Shift showing the wrong bag", description: "Picking the dark roast in the hero shows the Kochere bag instead of Night Shift.", label: "Bug" },
];

const SCREENTIME: Seed[] = [
  { title: "Sync screen time across devices", description: "Add up time from a phone, a tablet and a laptop into one total.", label: "Feature", backlog: true },
  { title: "Add a home screen widget", description: "A small widget with today's total and the change from yesterday.", label: "Feature", backlog: true },
  { title: "Add a bedtime reminder setting", description: "A row under the app list: \"Remind me to stop at\" and a time picker. Keep it in @AppStorage.", label: "Feature" },
  { title: "Show the daily average under the chart", description: "Under the bars: \"2h 51m a day on average\". Use the seven days in the chart.", label: "Feature" },
  { title: "Show pickups under today's total", description: "Under the change from yesterday, e.g. \"52 pickups\". The count is in Usage.swift.", label: "Feature" },
  { title: "Fix the app list showing least-used apps first", description: "Apps today should be most used first. Right now Maps is at the top and Safari at the bottom.", label: "Bug" },
  { title: "Fix the chart highlighting the wrong day", description: "The bar in ink should be today, the last one. It's the first day of the week instead.", label: "Bug" },
  { title: "Fix times gaining an extra hour", description: "Instagram's 45 minutes today shows as 1h 45m, and Safari's 90-minute limit as 2h 30m.", label: "Bug" },
];

const DEMOS: Demo[] = [
  { key: "coffee", project: "Kettle & Comet", repo: "~/Projects/personal/alto-demo", site: "kettle-comet", run: { kind: "web", port: 4321 }, seeds: COFFEE },
  { key: "screentime", project: "Lull", repo: "~/Projects/personal/alto-demo-lull", site: "lull", run: { kind: "ios", scheme: "Lull", bundleId: "demo.alto.lull" }, seeds: SCREENTIME },
];
const repoDir = (d: Demo) => expandHome(d.repo);

// --- Linear -------------------------------------------------------------------------------------

const linear = new LinearClient({ apiKey: process.env.LINEAR_API_KEY });
const gql = async <T>(query: string, vars: Record<string, unknown> = {}): Promise<T> => (await linear.client.rawRequest<T, typeof vars>(query, vars)).data!;

type Team = { id: string; states: { nodes: { id: string; type: string; name: string; position: number }[] }; labels: { nodes: { id: string; name: string }[] } };

async function team(): Promise<Team> {
  if (!process.env.LINEAR_API_KEY) throw new Error(`demo needs LINEAR_API_KEY (in ${envFile})`);
  const r = await gql<{ teams: { nodes: Team[] } }>(
    `query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id states { nodes { id type name position } } labels { nodes { id name } } } } }`,
    { key: TEAM },
  );
  const t = r.teams.nodes[0];
  if (!t) throw new Error(`No Linear team ${TEAM}`);
  return t;
}

const stateOf = (t: Team, type: string) => t.states.nodes.filter((s) => s.type === type).sort((a, b) => a.position - b.position)[0]!.id;

async function project(t: Team, d: Demo, create: boolean): Promise<string | undefined> {
  const r = await gql<{ projects: { nodes: { id: string }[] } }>(`query($name: String!) { projects(filter: { name: { eq: $name } }) { nodes { id } } }`, { name: d.project });
  if (r.projects.nodes[0]) return r.projects.nodes[0].id;
  if (!create) return undefined;
  const c = await gql<{ projectCreate: { project: { id: string } } }>(
    `mutation($name: String!, $teamIds: [String!]!) { projectCreate(input: { name: $name, teamIds: $teamIds }) { project { id } } }`,
    { name: d.project, teamIds: [t.id] },
  );
  console.log(`Created Linear project ${d.project}`);
  return c.projectCreate.project.id;
}

async function cancelOpenIssues(t: Team, projectId: string) {
  const r = await gql<{ issues: { nodes: { id: string; identifier: string }[] } }>(
    `query($p: ID!) { issues(first: 100, filter: { project: { id: { eq: $p } }, state: { type: { nin: ["completed", "canceled"] } } }) { nodes { id identifier } } }`,
    { p: projectId },
  );
  const canceled = stateOf(t, "canceled");
  for (const i of r.issues.nodes) await linear.updateIssue(i.id, { stateId: canceled });
  if (r.issues.nodes.length) console.log(`Canceled ${r.issues.nodes.map((i) => i.identifier).join(", ")}`);
}

async function seedIssues(t: Team, projectId: string, seeds: Seed[]) {
  const me = (await linear.viewer).id;
  const create = async (s: Seed, parentId?: string): Promise<string> => {
    const res = await linear.createIssue({
      teamId: t.id,
      projectId,
      parentId,
      assigneeId: me,
      title: s.title,
      description: s.description,
      stateId: stateOf(t, s.backlog ? "backlog" : "unstarted"),
      labelIds: s.label && !parentId ? t.labels.nodes.filter((l) => l.name === s.label).map((l) => l.id) : undefined,
    });
    const issue = (await res.issue)!;
    console.log(`${parentId ? "  " : ""}${issue.identifier} ${issue.title}`);
    for (const c of s.children ?? []) await create(c, issue.id);
    return issue.id;
  };
  for (const s of seeds) await create(s);
}

// --- Repo ---------------------------------------------------------------------------------------

const run = (cmd: string, d: Demo, args: string[]) => execFileSync(cmd, args, { cwd: repoDir(d), encoding: "utf8" }).trim();

/** Each demo's files live in scripts/demo/<site> and are copied into its repo as the seed. */
const SITES = join(dirname(new URL(import.meta.url).pathname), "demo");

function writeSite(d: Demo, dir: string) {
  mkdirSync(dir, { recursive: true });
  cpSync(join(SITES, d.site), dir, { recursive: true });
}

function createRepo(d: Demo) {
  const REPO = repoDir(d), git = (...a: string[]) => run("git", d, a), gh = (...a: string[]) => run("gh", d, a);
  if (existsSync(join(REPO, ".git"))) return;
  mkdirSync(REPO, { recursive: true });
  writeSite(d, REPO);
  git("init", "-b", "main");
  git("add", "-A");
  git("commit", "-m", `${d.project}: the site`);
  git("tag", SEED_TAG);
  gh("repo", "create", basename(REPO), "--private", "--source", ".", "--push");
  git("push", "origin", SEED_TAG);
  console.log(`Created ${REPO} and its GitHub repo`);
}

/** Closes open PRs, removes worktrees and their branches, and puts main back on the seed commit. */
function resetRepo(d: Demo) {
  const REPO = repoDir(d), git = (...a: string[]) => run("git", d, a), gh = (...a: string[]) => run("gh", d, a);
  if (!existsSync(join(REPO, ".git"))) throw new Error(`${REPO} doesn't exist; run setup first`);
  for (const n of gh("pr", "list", "--state", "open", "--json", "number", "-q", ".[].number").split("\n").filter(Boolean)) {
    gh("pr", "close", n, "--delete-branch");
    console.log(`Closed PR #${n}`);
  }
  const wt = join(REPO, ".claude", "worktrees");
  for (const d of existsSync(wt) ? readdirSync(wt) : []) git("worktree", "remove", "--force", join(wt, d));
  git("worktree", "prune");
  git("checkout", "-q", "main");
  // Rewind the remote first: alto's cleanup can pull main mid-reset and would bring the merged fixes back.
  git("push", "-q", "--force", "origin", `${SEED_TAG}^{commit}:refs/heads/main`);
  git("reset", "-q", "--hard", SEED_TAG);
  // The seed in scripts/demo may have changed since setup: replace the repo's files with it and commit it as the new seed.
  git("rm", "-rq", "--", ".");
  writeSite(d, REPO);
  git("add", "-A");
  if (git("status", "--porcelain")) {
    git("commit", "-q", "-m", `${d.project}: the site`);
    git("tag", "-f", SEED_TAG);
    git("push", "-q", "--force", "origin", SEED_TAG);
    console.log("Updated the seed site");
  }
  for (const b of git("branch", "--format=%(refname:short)").split("\n").filter((b) => b && b !== "main")) git("branch", "-D", b);
  git("push", "-q", "--force", "origin", "main");
  for (const b of git("ls-remote", "--heads", "origin").split("\n").map((l) => l.split("refs/heads/")[1]).filter((b) => b && b !== "main")) {
    git("push", "-q", "origin", "--delete", b!);
  }
  console.log(`${basename(REPO)} back at the seed commit`);
}

// --- Preview ------------------------------------------------------------------------------------

const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };
const RELOAD = `<script>new EventSource("/__reload").onmessage = () => location.reload();</script>`;

/** Every few seconds, fast-forwards the demo repo's main from origin and calls onChange when it moved. */
function watchMain(d: Demo, onChange: () => void) {
  const REPO = repoDir(d), git = (...a: string[]) => run("git", d, a);
  let head = git("rev-parse", "HEAD");
  setInterval(() => {
    try {
      const quiet = { cwd: REPO, stdio: "pipe" } as const;
      execFileSync("git", ["fetch", "-q", "origin", "main"], quiet);
      execFileSync("git", ["merge", "-q", "--ff-only", "origin/main"], quiet);
    } catch {
      return; // offline, or main isn't checked out: try again next tick
    }
    const now = git("rev-parse", "HEAD");
    if (now === head) return;
    head = now;
    console.log(`${d.key}: main → ${git("log", "-1", "--format=%h %s")}`);
    onChange();
  }, 3000);
}

/** Serves a site's main checkout on localhost and reloads open pages when a merged PR lands on main. */
function serveWeb(d: Demo, port: number) {
  const REPO = repoDir(d);
  const clients = new Set<ServerResponse>();
  createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    if (path === "/__reload") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    const file = normalize(join(REPO, path === "/" ? "index.html" : path));
    if (!file.startsWith(REPO + "/") || !existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end();
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    const body = readFileSync(file);
    res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    res.end(type === "text/html" ? body.toString().replace("</body>", `${RELOAD}\n</body>`) : body);
  }).listen(port, () => console.log(`Serving ${REPO} at http://localhost:${port} (ctrl+c to stop)`));
  watchMain(d, () => { for (const c of clients) c.write("data: reload\n\n"); });
}

type Sim = { udid: string; name: string; state: string };
const SIM_NAME = process.env.DEMO_SIMULATOR ?? "Alto Demo";

/**
 * The simulator named DEMO_SIMULATOR (default "Alto Demo"), created on the newest iOS runtime if missing. A simulator
 * of its own, so serve never takes over one another session is using.
 */
function simulator(): Sim {
  const simctl = (...args: string[]) => execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8" }).trim();
  const devices = () => Object.values((JSON.parse(simctl("list", "devices", "available", "-j")) as { devices: Record<string, Sim[]> }).devices).flat();
  const found = devices().find((s) => s.name === SIM_NAME || s.udid === SIM_NAME);
  if (found) return found;
  type Runtime = { identifier: string; platform: string; isAvailable: boolean; supportedDeviceTypes: { identifier: string; name: string }[] };
  const runtime = (JSON.parse(simctl("list", "runtimes", "-j")) as { runtimes: Runtime[] }).runtimes.filter((r) => r.platform === "iOS" && r.isAvailable).at(-1);
  const phones = runtime?.supportedDeviceTypes.filter((t) => t.name.startsWith("iPhone")) ?? [];
  const model = (t: { name: string }) => Number(/^iPhone (\d+) Pro$/.exec(t.name)?.[1] ?? 0);
  const type = phones.reduce<(typeof phones)[number] | undefined>((a, t) => (!a || model(t) > model(a) ? t : a), undefined);
  if (!runtime || !type) throw new Error("No iOS simulator runtime; install one in Xcode → Settings → Components");
  const udid = simctl("create", SIM_NAME, type.identifier, runtime.identifier);
  console.log(`Created simulator ${SIM_NAME} (${type.name})`);
  return { udid, name: SIM_NAME, state: "Shutdown" };
}

/** Builds the app's main checkout, runs it in the simulator, and rebuilds and relaunches it when a merged PR lands on main. */
function serveIos(d: Demo, scheme: string, bundleId: string) {
  const REPO = repoDir(d), sim = simulator();
  const sh = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { cwd: REPO, stdio: "pipe", encoding: "utf8" });
  if (sim.state !== "Booted") sh("xcrun", "simctl", "boot", sim.udid);
  // Xcode 27 replaced Simulator.app with DeviceHub (com.apple.dt.Devices)
  const opened = [["-a", "Simulator"], ["-b", "com.apple.dt.Devices"]].some((args) => {
    try {
      sh("open", ...args);
      return true;
    } catch {
      return false;
    }
  });
  if (!opened) console.warn("Couldn't open Simulator or DeviceHub; the app still runs, open its window by hand");
  const relaunch = () => {
    try {
      sh("xcodebuild", "-scheme", scheme, "-destination", `id=${sim.udid}`, "-derivedDataPath", "build", "CODE_SIGNING_ALLOWED=NO", "-quiet", "build");
    } catch (e) {
      console.error(`${d.key}: build failed\n${(e as { stdout?: string }).stdout ?? e}`);
      return;
    }
    sh("xcrun", "simctl", "install", sim.udid, join(REPO, "build", "Build", "Products", "Debug-iphonesimulator", `${scheme}.app`));
    sh("xcrun", "simctl", "launch", "--terminate-running-process", sim.udid, bundleId);
  };
  console.log(`Building ${scheme} for ${sim.name}…`);
  relaunch();
  console.log(`Running ${REPO} in ${sim.name} (ctrl+c to stop)`);
  watchMain(d, relaunch);
}

function serve(d: Demo) {
  if (!existsSync(join(repoDir(d), ".git"))) throw new Error(`${repoDir(d)} doesn't exist; run setup first`);
  if (d.run.kind === "web") serveWeb(d, d.run.port);
  else serveIos(d, d.run.scheme, d.run.bundleId);
}

// --- Config -------------------------------------------------------------------------------------

type Row = { team: string; project?: string; demo?: boolean };

/**
 * Adds or removes the config.json rows for these demos, editing in place (through its symlink) and keeping every
 * other key as written. Demo rows in TEAM for a project no longer in DEMOS (e.g. the old "Alto Demo") are dropped.
 */
function setConfigRows(demos: Demo[], on: boolean) {
  const cfg = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  const names = new Set(demos.map((d) => d.project)), known = new Set(DEMOS.map((d) => d.project));
  const ours = (p: Row) => p.team === TEAM && (names.has(p.project ?? "") || (p.demo && !known.has(p.project ?? "")));
  const rest = (cfg.projects ?? []).filter((p: Row) => !ours(p));
  const rows = demos.map((d) => ({ team: TEAM, project: d.project, repo: d.repo, session: d.project, demo: true }));
  const next = on ? [...rest, ...rows] : rest;
  if (JSON.stringify(next) === JSON.stringify(cfg.projects)) return;
  writeFileSync(CONFIG_PATH, JSON.stringify({ ...cfg, projects: next }, null, 2) + "\n");
  console.log(`${on ? "Set" : "Removed"} ${[...names].join(", ")} in ${CONFIG_PATH}`);
}

// --- Commands -----------------------------------------------------------------------------------

const [cmd, ...args] = process.argv.slice(2);
const pick = (key?: string): Demo[] => {
  if (!key) return DEMOS;
  const d = DEMOS.find((d) => d.key === key);
  if (!d) throw new Error(`No demo ${key}; one of ${DEMOS.map((d) => d.key).join(", ")}`);
  return [d];
};

if (cmd === "serve") {
  for (const d of pick(args[0])) serve(d);
} else if (cmd === "site") {
  const dir = args[0];
  if (!dir) throw new Error("usage: npm run demo -- site <dir> [demo]");
  for (const d of pick(args[1])) {
    writeSite(d, join(dir, d.key));
    console.log(`Wrote ${d.project} to ${join(dir, d.key)}`);
  }
} else if (cmd === "setup") {
  const t = await team();
  const demos = pick(args[0]);
  for (const d of demos) {
    createRepo(d);
    const p = (await project(t, d, true))!;
    await cancelOpenIssues(t, p);
    await seedIssues(t, p, d.seeds);
  }
  setConfigRows(demos, true);
} else if (cmd === "reset") {
  const t = await team();
  for (const d of pick(args[0])) {
    const p = await project(t, d, false);
    if (!p) throw new Error(`No Linear project ${d.project}; run setup first`);
    await cancelOpenIssues(t, p);
    resetRepo(d);
    await seedIssues(t, p, d.seeds);
  }
} else if (cmd === "teardown") {
  const t = await team();
  const demos = pick(args[0]);
  for (const d of demos) {
    const p = await project(t, d, false);
    if (p) await cancelOpenIssues(t, p);
  }
  setConfigRows(demos, false);
} else {
  console.log(`usage: npm run demo -- setup | reset | serve | site <dir> | teardown [${DEMOS.map((d) => d.key).join(" | ")}]`);
  process.exit(1);
}
