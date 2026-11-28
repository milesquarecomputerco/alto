// Seeds and resets the demo used to record the alto walkthrough (docs/demo-video.md).
//
//   npm run demo -- setup      first time: demo repo + GitHub remote, Linear project, config row, issues
//   npm run demo -- reset      before each take: cancel leftover issues, close PRs, rewind main, reseed
//   npm run demo -- serve      during a take: the page at http://localhost:4321, live-reloading as PRs merge
//   npm run demo -- site <dir>  write the seed site to <dir>, to check design changes without a reset
//   npm run demo -- teardown   cancel demo issues and drop the config row (repo and project are kept)
//
// Env: DEMO_TEAM (default SIDE), DEMO_REPO (default ~/Projects/personal/alto-demo).
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { basename, dirname, extname, join, normalize } from "node:path";
import { LinearClient } from "@linear/sdk";
import { CONFIG_PATH, expandHome } from "../src/config.ts";

const envFile = join(dirname(CONFIG_PATH), ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const TEAM = process.env.DEMO_TEAM ?? "SIDE";
const PROJECT = "Alto Demo";
const SESSION = "Demo";
const REPO_CONFIG = process.env.DEMO_REPO ?? "~/Projects/personal/alto-demo";
const PORT = 4321;
const REPO = expandHome(REPO_CONFIG);
const SEED_TAG = "demo-seed";

type Seed = { title: string; description: string; label?: string; backlog?: boolean; children?: Seed[] };

/**
 * The site starts finished (scripts/demo/kettle-comet). Issues are features to add and bugs planted in it to fix,
 * each in its own corner of the code so agents can work in parallel. A fourth bug, the header's Subscribe link
 * pointing at #pricng, isn't seeded: it's filed live with quick capture in the video.
 * Order matters: Linear lists newest first within a status, so the first issue on screen is created last.
 */
const SEEDS: Seed[] = [
  { title: "Translate the site to Spanish", description: "A language switch in the header with a Spanish version of every section.", label: "Feature", backlog: true },
  { title: "Add gift subscriptions", description: "Let people buy 3 or 6 months of deliveries for someone else.", label: "Feature", backlog: true },
  { title: "Add a newsletter signup above the footer", description: "An email field and a button. No backend yet: show a short thank-you line on submit.", label: "Feature" },
  { title: "Show the price per bag under the total", description: "Under the price in Pricing, e.g. \"$16 per 250g bag\". It should update with the size.", label: "Feature" },
  { title: "Show the next roast date in the hero", description: "Under the roast caption: \"Next roast Monday, Dec 1\". Roasts are every other Monday.", label: "Feature" },
  { title: "Fix the squashed logo", description: "The logo should be a round dot. In the header and footer it's squashed into an oval.", label: "Bug" },
  { title: "Fix the 1kg plan showing the Duo price", description: "Picking \"One 1kg bag\" in Pricing shows $32. It should be $60.", label: "Bug" },
  { title: "Fix Night Shift showing the wrong bag", description: "Picking the dark roast in the hero shows the Kochere bag instead of Night Shift.", label: "Bug" },
];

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

async function project(t: Team, create: boolean): Promise<string | undefined> {
  const r = await gql<{ projects: { nodes: { id: string }[] } }>(`query($name: String!) { projects(filter: { name: { eq: $name } }) { nodes { id } } }`, { name: PROJECT });
  if (r.projects.nodes[0]) return r.projects.nodes[0].id;
  if (!create) return undefined;
  const c = await gql<{ projectCreate: { project: { id: string } } }>(
    `mutation($name: String!, $teamIds: [String!]!) { projectCreate(input: { name: $name, teamIds: $teamIds }) { project { id } } }`,
    { name: PROJECT, teamIds: [t.id] },
  );
  console.log(`Created Linear project ${PROJECT}`);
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

async function seedIssues(t: Team, projectId: string) {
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
  for (const s of SEEDS) await create(s);
}

// --- Repo ---------------------------------------------------------------------------------------

const git = (...args: string[]) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" }).trim();
const gh = (...args: string[]) => execFileSync("gh", args, { cwd: REPO, encoding: "utf8" }).trim();

/**
 * Kettle & Comet, a made-up coffee subscription: a finished one-page site with planted bugs (see SEEDS).
 * Its files live in scripts/demo/kettle-comet and are copied into the demo repo as the seed.
 */
const SITE_DIR = join(dirname(new URL(import.meta.url).pathname), "demo", "kettle-comet");

function writeSite(dir: string) {
  mkdirSync(dir, { recursive: true });
  cpSync(SITE_DIR, dir, { recursive: true });
}

function createRepo() {
  if (existsSync(join(REPO, ".git"))) return;
  mkdirSync(REPO, { recursive: true });
  writeSite(REPO);
  git("init", "-b", "main");
  git("add", "-A");
  git("commit", "-m", "Kettle & Comet: the site");
  git("tag", SEED_TAG);
  gh("repo", "create", basename(REPO), "--private", "--source", ".", "--push");
  git("push", "origin", SEED_TAG);
  console.log(`Created ${REPO} and its GitHub repo`);
}

/** Closes open PRs, removes worktrees and their branches, and puts main back on the seed commit. */
function resetRepo() {
  if (!existsSync(join(REPO, ".git"))) throw new Error(`${REPO} doesn't exist; run setup first`);
  for (const n of gh("pr", "list", "--state", "open", "--json", "number", "-q", ".[].number").split("\n").filter(Boolean)) {
    gh("pr", "close", n, "--delete-branch");
    console.log(`Closed PR #${n}`);
  }
  const wt = join(REPO, ".claude", "worktrees");
  for (const d of existsSync(wt) ? readdirSync(wt) : []) git("worktree", "remove", "--force", join(wt, d));
  git("worktree", "prune");
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", SEED_TAG);
  // The seed in scripts/demo may have changed since setup: replace the repo's files with it and commit it as the new seed.
  git("rm", "-rq", "--", ".");
  writeSite(REPO);
  git("add", "-A");
  if (git("status", "--porcelain")) {
    git("commit", "-q", "-m", "Kettle & Comet: the site");
    git("tag", "-f", SEED_TAG);
    git("push", "-q", "--force", "origin", SEED_TAG);
    console.log("Updated the seed site");
  }
  for (const b of git("branch", "--format=%(refname:short)").split("\n").filter((b) => b && b !== "main")) git("branch", "-D", b);
  git("push", "-q", "--force", "origin", "main");
  for (const b of git("ls-remote", "--heads", "origin").split("\n").map((l) => l.split("refs/heads/")[1]).filter((b) => b && b !== "main")) {
    git("push", "-q", "origin", "--delete", b!);
  }
  console.log("Repo back at the seed commit");
}

// --- Preview ------------------------------------------------------------------------------------

const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };
const RELOAD = `<script>new EventSource("/__reload").onmessage = () => location.reload();</script>`;

/**
 * Serves the demo repo's main checkout on localhost and reloads open pages when it changes. Every few seconds
 * it fast-forwards main from origin, so each merged PR shows up on the page by itself.
 */
function serve() {
  if (!existsSync(join(REPO, ".git"))) throw new Error(`${REPO} doesn't exist; run setup first`);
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
  }).listen(PORT, () => console.log(`Serving ${REPO} at http://localhost:${PORT} (ctrl+c to stop)`));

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
    console.log(`main → ${git("log", "-1", "--format=%h %s")}`);
    for (const c of clients) c.write("data: reload\n\n");
  }, 3000);
}

// --- Config -------------------------------------------------------------------------------------

/** Edits config.json in place (through its symlink), keeping every other key as written. */
function setConfigRow(on: boolean) {
  const cfg = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  const rest = (cfg.projects ?? []).filter((p: { team: string; project?: string }) => !(p.team === TEAM && p.project === PROJECT));
  const next = on ? [...rest, { team: TEAM, project: PROJECT, repo: REPO_CONFIG, session: SESSION, demo: true }] : rest;
  if (JSON.stringify(next) === JSON.stringify(cfg.projects)) return;
  writeFileSync(CONFIG_PATH, JSON.stringify({ ...cfg, projects: next }, null, 2) + "\n");
  console.log(`${on ? "Added" : "Removed"} ${PROJECT} in ${CONFIG_PATH}`);
}

// --- Commands -----------------------------------------------------------------------------------

const cmd = process.argv[2];
if (cmd === "serve") {
  serve();
} else if (cmd === "site") {
  const dir = process.argv[3];
  if (!dir) throw new Error("usage: npm run demo -- site <dir>");
  writeSite(dir);
  console.log(`Wrote the seed site to ${dir}`);
} else if (cmd === "setup") {
  const t = await team();
  createRepo();
  const p = (await project(t, true))!;
  setConfigRow(true);
  await cancelOpenIssues(t, p);
  await seedIssues(t, p);
} else if (cmd === "reset") {
  const t = await team();
  const p = await project(t, false);
  if (!p) throw new Error(`No Linear project ${PROJECT}; run setup first`);
  await cancelOpenIssues(t, p);
  resetRepo();
  await seedIssues(t, p);
} else if (cmd === "teardown") {
  const t = await team();
  const p = await project(t, false);
  if (p) await cancelOpenIssues(t, p);
  setConfigRow(false);
} else {
  console.log("usage: npm run demo -- setup | reset | serve | site <dir> | teardown");
  process.exit(1);
}
