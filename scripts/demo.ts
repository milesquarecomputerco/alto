// Seeds and resets the demo used to record the alto walkthrough (docs/demo-video.md).
//
//   npm run demo -- setup      first time: demo repo + GitHub remote, Linear project, config row, issues
//   npm run demo -- reset      before each take: cancel leftover issues, close PRs, rewind main, reseed
//   npm run demo -- serve      during a take: the page at http://localhost:4321, live-reloading as PRs merge
//   npm run demo -- teardown   cancel demo issues and drop the config row (repo and project are kept)
//
// Env: DEMO_TEAM (default SIDE), DEMO_REPO (default ~/Projects/personal/alto-demo).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

const section = (name: string, what: string) =>
  `${what}\n\nOnly edit \`sections/${name}.js\` and \`sections/${name}.css\`; other agents are building the other sections at the same time.`;

/** Order matters: Linear lists newest first within a status, so the landing page is created last and tops Todo. */
const SEEDS: Seed[] = [
  { title: "Translate the site to Spanish", description: "A language switch in the header with a Spanish version of every section.", label: "Feature", backlog: true },
  { title: "Add a gift subscription option", description: "Let people buy 3 or 6 months for someone else.", label: "Feature", backlog: true },
  { title: "Add a newsletter signup", description: "An email field above the footer. No backend yet: show a thank-you message on submit.", label: "Feature" },
  { title: "Fix the stretched logo in the header", description: "The logo is squashed wide. It should keep its proportions.", label: "Bug" },
  {
    title: "Build the Kettle & Comet landing page",
    description: "Fill in each section of the page. One sub-issue per section, so agents can build them in parallel.",
    label: "Feature",
    children: [
      { title: "Build the hero section", description: section("hero", "Headline, one-line pitch and a Subscribe button that scrolls to #pricing.") },
      { title: "Build the how-it-works section", description: section("how", "Three steps: pick your roast, we roast to order, it lands every two weeks.") },
      { title: "Build the pricing section", description: section("pricing", "Three plans as cards: Solo $18, Duo $32, Office $60 per delivery. Highlight Duo.") },
      { title: "Build the testimonials section", description: section("testimonials", "Three short quotes from made-up customers, with first names only.") },
      { title: "Build the FAQ section", description: section("faq", "Five questions as expandable <details>: shipping, pausing, grind, cancelling, origins.") },
    ],
  },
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

const SECTIONS = ["hero", "how", "pricing", "testimonials", "faq"];
const LABELS: Record<string, string> = { hero: "Hero", how: "How it works", pricing: "Pricing", testimonials: "Testimonials", faq: "FAQ" };

/**
 * Kettle & Comet, a made-up coffee subscription. Each section is a stub in its own files, already linked from
 * index.html, so five agents can build five sections without touching the same lines.
 * Two planted bugs: the logo is stretched (a seeded issue) and the header's Subscribe link points at #pricng
 * (filed live with quick capture in the video).
 */
const SITE: Record<string, string> = {
  "index.html": `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Kettle & Comet</title>
  <link rel="icon" href="logo.svg">
  <link rel="stylesheet" href="style.css">
${SECTIONS.map((s) => `  <link rel="stylesheet" href="sections/${s}.css">`).join("\n")}
</head>
<body>
  <header>
    <a href="#" class="brand"><img class="logo" src="logo.svg" alt="Kettle & Comet"></a>

    <nav>
      <a href="#how">How it works</a>
      <a href="#faq">FAQ</a>
      <a href="#pricng" class="button">Subscribe</a>
    </nav>
  </header>
  <main>
${SECTIONS.map((s) => `    <section id="${s}"></section>`).join("\n")}
  </main>
  <footer>Kettle & Comet · Small-batch coffee, every two weeks.</footer>
  <script src="app.js"></script>
${SECTIONS.map((s) => `  <script src="sections/${s}.js"></script>`).join("\n")}
</body>
</html>
`,
  "logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" preserveAspectRatio="none">
  <circle cx="24" cy="24" r="22" fill="#2b1d14"/>
  <path d="M14 20h18v8a9 9 0 0 1-18 0z" fill="#f4e9dc"/>
  <path d="M32 22h3a3 3 0 0 1 0 6h-3" fill="none" stroke="#f4e9dc" stroke-width="2"/>
  <circle cx="34" cy="12" r="2.5" fill="#f2a541"/>
</svg>
`,
  "style.css": `:root {
  --bg: #fbf7f2;
  --ink: #2b1d14;
  --muted: #7a6a5d;
  --accent: #f2a541;
  --card: #ffffff;
  --radius: 14px;
  font-family: ui-rounded, system-ui, sans-serif;
  color: var(--ink);
  background: var(--bg);
}
body { margin: 0; }
header { display: flex; align-items: center; justify-content: space-between; padding: 1rem 2rem; }
.logo { width: 160px; height: 44px; display: block; }
nav { display: flex; gap: 1.5rem; align-items: center; }
nav a { color: var(--ink); text-decoration: none; }
.button { background: var(--ink); color: var(--bg) !important; padding: 0.55rem 1.1rem; border-radius: 999px; }
main { max-width: 64rem; margin: 0 auto; padding: 0 2rem; }
section { margin: 2rem 0; }
.placeholder { border: 2px dashed #d9cbbd; border-radius: var(--radius); padding: 3rem; text-align: center; color: var(--muted); }
footer { text-align: center; color: var(--muted); padding: 3rem 2rem; font-size: 0.875rem; }
`,
  "app.js": `/** Fills a section. Each sections/<name>.js calls this once with its HTML. */
function section(id, html) {
  document.getElementById(id).innerHTML = html;
}
`,
  ...Object.fromEntries(
    SECTIONS.flatMap((s) => [
      [`sections/${s}.js`, `// ${LABELS[s]}: a stub. Replace the HTML with the real section.\nsection("${s}", \`<div class="placeholder">${LABELS[s]}</div>\`);\n`],
      [`sections/${s}.css`, `/* ${LABELS[s]} styles. Scope rules under #${s}. */\n`],
    ]),
  ),
  "CLAUDE.md": `# Kettle & Comet

Demo repo for recording alto: a landing page for a made-up coffee subscription. Static: index.html, style.css, app.js, logo.svg, and one \`sections/<name>.js\` + \`.css\` per section. No build, no tests.

- Make the change and open the PR quickly. Don't ask questions; pick a sensible default
- A section issue edits only its own \`sections/<name>.js\` and \`.css\`. Other agents build the other sections at the same time
- Use the colors and radius in style.css's \`:root\`. Warm, simple, generous spacing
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
  git("commit", "-m", "Kettle & Comet: landing page skeleton");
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

// --- Preview ------------------------------------------------------------------------------------

const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };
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
  console.log("usage: npm run demo -- setup | reset | serve | teardown");
  process.exit(1);
}
