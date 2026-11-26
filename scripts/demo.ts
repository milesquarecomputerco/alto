// Seeds and resets the demo used to record the alto walkthrough (docs/demo-video.md).
//
//   npm run demo -- setup      first time: demo repo + GitHub remote, Linear project, config row, issues
//   npm run demo -- reset      before each take: cancel leftover issues, close PRs, rewind main, reseed
//   npm run demo -- teardown   cancel demo issues and drop the config row (repo and project are kept)
//
// Env: DEMO_TEAM (default SIDE), DEMO_REPO (default ~/Projects/personal/alto-demo).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { LinearClient } from "@linear/sdk";
import { CONFIG_PATH, expandHome } from "../src/config.ts";

const envFile = join(dirname(CONFIG_PATH), ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
if (!process.env.LINEAR_API_KEY) throw new Error(`demo needs LINEAR_API_KEY (in ${envFile})`);

const TEAM = process.env.DEMO_TEAM ?? "SIDE";
const PROJECT = "Alto Demo";
const SESSION = "Demo";
const REPO_CONFIG = process.env.DEMO_REPO ?? "~/Projects/personal/alto-demo";
const REPO = expandHome(REPO_CONFIG);
const SEED_TAG = "demo-seed";

type Seed = { title: string; description: string; label?: string; backlog?: boolean; children?: Seed[] };

const SMALL = "\n\nDemo task: make the smallest change that works.";

/** Order matters: Linear lists newest first within a status, so the scene-1 issue is created last. */
const SEEDS: Seed[] = [
  { title: "Play a sound when the timer ends", description: "A short chime so you notice the end of a session in another tab." + SMALL, label: "Feature", backlog: true },
  { title: "Remember the last timer length", description: "Save the chosen length in localStorage and restore it on load." + SMALL, label: "Improvement", backlog: true },
  {
    title: "Launch v1",
    description: "Everything left before sharing Tempo.",
    children: [
      { title: "Add a favicon", description: "An emoji tomato favicon via an inline SVG data URL." + SMALL },
      { title: "Write the README", description: "What Tempo is and how to open it." + SMALL },
      { title: "Add Open Graph tags", description: "Title and description for link previews." + SMALL },
    ],
  },
  { title: "Add a keyboard shortcut to start the timer", description: "Space starts and pauses the timer." + SMALL, label: "Feature" },
  { title: "Show today's date in the header", description: "Under the title, e.g. \"Tuesday, November 25\"." + SMALL, label: "Improvement" },
  { title: "Add a dark mode toggle", description: "A button in the header that switches to a dark theme and remembers the choice." + SMALL, label: "Feature" },
];

// --- Linear -------------------------------------------------------------------------------------

const linear = new LinearClient({ apiKey: process.env.LINEAR_API_KEY });
const gql = async <T>(query: string, vars: Record<string, unknown> = {}): Promise<T> => (await linear.client.rawRequest<T, typeof vars>(query, vars)).data!;

type Team = { id: string; states: { nodes: { id: string; type: string; name: string; position: number }[] }; labels: { nodes: { id: string; name: string }[] } };

async function team(): Promise<Team> {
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

const SITE: Record<string, string> = {
  "index.html": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tempo</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header><h1>Tempo</h1></header>
  <main>
    <p id="time">25:00</p>
    <div class="controls">
      <button id="start">Start</button>
      <button id="reset">Reset</button>
    </div>
  </main>
  <footer>A tiny focus timer.</footer>
  <script src="app.js"></script>
</body>
</html>
`,
  "style.css": `body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; text-align: center; color: #1c1c1c; background: #fafaf7; }
#time { font-size: 5rem; font-variant-numeric: tabular-nums; margin: 2rem 0; }
button { font: inherit; padding: 0.5rem 1.25rem; border-radius: 0.5rem; border: 1px solid #ccc; background: white; cursor: pointer; }
footer { margin-top: 4rem; color: #888; font-size: 0.875rem; }
`,
  "app.js": `const LENGTH = 25 * 60;
let left = LENGTH, timer = null;
const time = document.getElementById("time");
const start = document.getElementById("start");
const render = () => (time.textContent = \`\${String(Math.floor(left / 60)).padStart(2, "0")}:\${String(left % 60).padStart(2, "0")}\`);
start.onclick = () => {
  if (timer) { clearInterval(timer); timer = null; start.textContent = "Start"; return; }
  timer = setInterval(() => { left = Math.max(0, left - 1); render(); }, 1000);
  start.textContent = "Pause";
};
document.getElementById("reset").onclick = () => { left = LENGTH; render(); };
`,
  "CLAUDE.md": `# Tempo

Demo repo for recording alto. A static page: index.html, style.css, app.js. No build, no tests.

- Make the smallest change that works. Don't ask questions; pick a sensible default
- Commit, push and open the PR as soon as the change is in. Skip screenshots and previews
`,
  ".claude/settings.json": JSON.stringify(
    { permissions: { allow: ["Edit", "Write", "Bash(git:*)", "Bash(gh pr:*)", "Bash(open:*)", "mcp__plugin_linear_linear__get_issue", "mcp__plugin_linear_linear__save_comment"] } },
    null,
    2,
  ) + "\n",
};

function createRepo() {
  if (existsSync(join(REPO, ".git"))) return;
  mkdirSync(REPO, { recursive: true });
  for (const [path, body] of Object.entries(SITE)) {
    mkdirSync(dirname(join(REPO, path)), { recursive: true });
    writeFileSync(join(REPO, path), body);
  }
  git("init", "-b", "main");
  git("add", "-A");
  git("commit", "-m", "Tempo: a tiny focus timer");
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
  for (const b of git("branch", "--format=%(refname:short)").split("\n").filter((b) => b && b !== "main")) git("branch", "-D", b);
  git("push", "-q", "--force", "origin", "main");
  for (const b of git("ls-remote", "--heads", "origin").split("\n").map((l) => l.split("refs/heads/")[1]).filter((b) => b && b !== "main")) {
    git("push", "-q", "origin", "--delete", b!);
  }
  console.log("Repo back at the seed commit");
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
const t = await team();
if (cmd === "setup") {
  createRepo();
  const p = (await project(t, true))!;
  setConfigRow(true);
  await cancelOpenIssues(t, p);
  await seedIssues(t, p);
} else if (cmd === "reset") {
  const p = await project(t, false);
  if (!p) throw new Error(`No Linear project ${PROJECT}; run setup first`);
  await cancelOpenIssues(t, p);
  resetRepo();
  await seedIssues(t, p);
} else if (cmd === "teardown") {
  const p = await project(t, false);
  if (p) await cancelOpenIssues(t, p);
  setConfigRow(false);
} else {
  console.log("usage: npm run demo -- setup | reset | teardown");
  process.exit(1);
}
