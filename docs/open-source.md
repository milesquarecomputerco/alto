# Open-sourcing alto

What it takes to make alto installable, configurable and customizable by someone who isn't me. Re-audited 2026-11-22 at `00261d4` (73 commits), on top of the first pass from 2026-11-08 (SIDE-31). Nothing here is decided yet.

**Short version:** history is clean and the deps are all permissive. alto needs Rex, which is a waitlist-only beta (macOS app, invites in waves): launching, agent status, Sessions and the Rex keys all call `rex`. Past that, the work is the same list most TUIs follow: a neutral default config, an install that doesn't need a clone, a `doctor` command, and a README with a GIF.

**Decision (2026-11-22):** launch during Rex's beta; enough people have invites. Rex beta access is a stated prerequisite, and a tmux backend is a later, separate project. Phases 1–3 run in order.

## Where it stands

| Area | Today | Gap |
|---|---|---|
| Install | `git clone`, `npm install`, symlink `bin/alto`; runs TS through `tsx` (a devDependency) | Can't `npm i -g` or `npx`. `alto` is taken on npm (0.0.1, someone else), so it ships as `@milesquarecomputerco/alto` |
| First run | Writes `DEFAULT_CONFIG` to `~/.config/alto/config.json`. That default is my 8 projects, `~/Projects/personal/…` paths, `nycjazz.guide` GSC and my agent-kit `guidelines` (`src/config.ts:60-83`) | A new user gets my projects and broken paths |
| Config | JSON, XDG paths, shallow merge over defaults, no validation | Typos fail quietly; no schema, so no editor autocomplete |
| Auth | `LINEAR_API_KEY` in `~/.config/alto/.env`, or `alto login` (Linear MCP, Keychain) | Good. Keychain is macOS-only, like Rex |
| Prompts | Every prompt is a file in `prompts/`, overridable from `~/.config/alto/prompts/` | Already the right shape. The defaults are written for me (see below) |
| Keys / theme | Hardcoded in `src/ui/App.tsx` (67 input branches) and `src/ui/theme.tsx` | No remapping or theme. Fine for v0 |
| Prerequisites | Rex + Remote Control, `claude`, `gh`, git, Node 24, optional `jq`, mise, `linctl` | Not listed in one place, not checked |
| Repo | LICENSE, CONTRIBUTING, SECURITY, issue templates and typecheck CI added (SIDE-139); no tests | |

Personal content to make neutral (fix forward, no history rewrite):

- **`src/config.ts`** default projects and guidelines (above)
- **`prompts/brief.md`**: "my side projects", the Thompson/Newport/Allen/Levine voice, a Harbor example. `log-day`, `log-rollup`, `log-signoff` say "my private work log for my side projects"; `capture.md` says "my guidelines"
- **`prompts/launch.md`** is `Work on {{id}}…`, which only works because my global CLAUDE.md says how to work an issue (status, branch, PR) and I have the Linear MCP
- **Work-specific features in core:** `linctl` (linear-app dev stacks) in `src/devservers.ts` and the `linctl` project flag; GSC via a hardcoded claude-seo plugin path (`src/seo.ts:9`)
- **Examples:** `awaxman11/…` branches in `src/cleanup.ts`, `src/stats.ts`, `docs/issue-sessions.md`; my repo names in `docs/issue-sessions.md`, `docs/decisions.md`

Done in SIDE-42: default config, prompts (built-in `workflow.md`, neutral brief and logs), GSC replaced by per-project `briefCommands`, examples. My setup lives in my `config.json` and `~/.config/alto/prompts/`. Left: `linctl` in core.

Unchanged since the first pass: no secrets in any commit; one author identity, my personal Gmail, which goes public with the history unless rewritten (Phase 3); macOS `open` in `src/ui/App.tsx` and `src/linear-mcp.ts`; alto reads all of `~/.claude/projects/**/*.jsonl` and `~/.claude/history.jsonl` for Stats and Log, which the README should say up front.

## What similar TUIs do

Checked: claude-squad, ccmanager, vibe-kanban, uzi (agent/worktree managers); lazygit, k9s, gh-dash, yazi (popular TUIs); Gemini CLI, Codex, Claude Code (npm CLIs); schpet/linear-cli.

| Topic | Common pattern | Closest examples | For alto |
|---|---|---|---|
| Install | Node CLIs: npm + `npx`, built to one JS file, `engines.node`, release from a tag-triggered Action. Go/Rust: GoReleaser + Homebrew tap + `curl \| sh` | [ccmanager](https://github.com/kbwo/ccmanager) (Ink, `tsc` → `dist/`, `npx ccmanager`); [Gemini CLI](https://github.com/google-gemini/gemini-cli) (esbuild bundle, `engines >=20`); [claude-squad](https://github.com/smtg-ai/claude-squad) (brew + install.sh) | esbuild/tsup to `dist/cli.js`, publish `@milesquarecomputerco/alto`, `npx` works. Homebrew tap later |
| First run | No wizard for config; defaults + example + a schema. Wizards only for auth | [linear-cli](https://github.com/schpet/linear-cli/blob/main/docs/authentication.md) (`auth login` → keyring, `config check`); [lazygit](https://github.com/jesseduffield/lazygit/blob/master/docs/Config.md) (`--config` prints defaults, `--print-config-dir`) | `alto init`: Linear sign-in, then pick teams/projects from the API and enter repo paths. It's the one thing a user can't guess |
| Config | JSON schema for autocomplete, env-var overrides, validation that names the bad field, per-repo override file | lazygit `schema/config.json`; k9s validates each file against schemas; ccmanager global + `.ccmanager.json` | Ship `config.schema.json`, add `"$schema"` to written configs, validate on load, `ALTO_CONFIG_DIR` |
| Customization | Keymap and theme in config; custom commands/hooks; templates | lazygit custom commands; k9s skins/plugins; ccmanager worktree hooks; claude-squad agent `profiles` | alto already has `setup`/`teardown` hooks, `agentCommand` and prompt overrides. Add keymap/theme only if asked |
| Health check | A command that prints paths and checks deps | `k9s info`, `cs debug`, `linear config check` | `alto doctor`: Rex + Remote Control, `claude`, `gh auth status`, git, Node, Linear auth, config paths. Run the same checks at startup with a readable message |
| Prerequisites | Listed in README; installer checks and offers to install | claude-squad (tmux, gh); ccmanager markets "no tmux dependency" | Prerequisites section, each with a link |
| README | Hero GIF made with [vhs](https://github.com/charmbracelet/vhs), `.tape` in repo; long README before a docs site | gh-dash, lazygit (records demos from integration tests) | `docs/demo.tape` + GIF up top. Current README is long but fine; split later |
| Hygiene | MIT or Apache-2.0; CONTRIBUTING; bug/feature issue templates; CI; release notes; a no-telemetry line | MIT: lazygit, gh-dash, yazi, ccmanager | MIT, typecheck in CI, "personal tool, issues welcome, PRs by discussion" |

## Config and onboarding

Nothing in the repo describes my setup. alto ships an opinionated Linear workflow instead, and every part of it can be changed.

### Defaults: the Linear workflow

- **One built-in workflow file, `prompts/workflow.md`.** How an agent works an issue: read it, work on the issue's `gitBranchName`, commit and title the PR with the ID, no `Fixes` line (branch + title link it), comment on the issue when done. How capture files one: imperative title ≤ 8 words, 1–3 line description, `Bug` / `Feature` / `Improvement` label when obvious, assigned to me, Todo (Backlog for "someday"). A generic version of my `agent-kit/guidelines/linear.md`, without my teams or style
- **Prompts use it.** `launch.md` and `capture.md` get it as `{{workflow}}`, so `Work on <ID>` no longer needs my CLAUDE.md or the Linear MCP
- **Adjust by layering, not forking.** Override `workflow.md` like any prompt (copy to `~/.config/alto/prompts/`). `guidelines: [...]` adds your own files on top; that's where my agent-kit paths go, in my config
- **Neutral voice.** Plain `brief.md` and log prompts ("your projects"). My four-writer persona becomes my override
- **Config holds only what's about you.** Written config is `$schema`, `projects` and any changed keys. Other settings stay as defaults in code, so improved defaults reach existing users instead of being frozen in at first run (the shallow merge in `loadConfig` already supports this)

### Onboarding: `alto init`

Runs on first launch when there's no config, and again any time to add or remove projects (keeps other settings).

1. **Connect Linear.** Paste a personal API key (saved to `~/.config/alto/.env`) or sign in through the MCP (`alto login`)
2. **Recommend.** Fetch issues assigned to you: open, plus completed or updated in the last 30 days. Group by team and project, rank by activity, and preselect any with open issues:
   ```
   Pick what alto tracks. Based on your issues.            space toggle · tab browse all · enter next
   [x] ENG / Web app            5 open · 12 done in 30d
   [x] ENG / Billing            2 open ·  3 done
   [x] OPS (no project)         4 open ·  9 done
   [ ] MKT / Launch site        0 open ·  1 done
   ```
   A team's issues without a project become a team-level row (`team` with no `project`, matching any issue in the team)
3. **Browse.** `tab` lists every team you belong to and its projects, with `/` to search, for work you haven't been assigned yet
4. **Repos.** For each pick, suggest a local clone: match GitHub PR links on its recent issues to a clone's `origin` remote, else match the project or team name against git repos under `~/Projects`, `~/code`, `~/src`, `~/dev` (two levels deep). Confirm or type a path. Rex session label defaults to the project name; `worktrees` defaults to on
5. **Review and write.** Show the config that will be written, then save. Next steps follow: `alto doctor`, Rex keybindings, status line

Both Linear paths need teams, projects and recent assigned issues. The API path has most of it (`fetchTeamProjects`); the MCP path would use the Linear MCP's `list_teams` / `list_projects`.

Later, if wanted: add or remove a project from inside alto (the empty Issues state and a key in Issues both open the same picker).

## Plan

Tracked in Linear: phases 1–2 under SIDE-39, phase 3 under SIDE-135.

### Phase 1: works for someone else's setup

- [ ] **Remove my setup.** `DEFAULT_CONFIG.projects` and `guidelines` → `[]`; my config lives only in `~/.config/alto/`. Empty Issues says "No projects yet: run `alto init`"
- [ ] **Linear workflow defaults.** `prompts/workflow.md`, wired into `launch.md` and `capture.md`; neutral brief and log prompts (see above)
- [ ] **`alto init`.** Recommend from assigned issues, browse, repo suggestions, review (see above)
- [ ] **Config schema + validation.** `config.schema.json` (from the `Config` type), `"$schema"` in written configs, errors that name the field
- [ ] **Optional integrations off by default.** `linctl` and GSC only run when configured (already true), and the claude-seo path is configurable or documented

### Phase 2: easy to install and diagnose

- [ ] **`alto doctor`** and startup checks (see table)
- [ ] **Build step.** esbuild → `dist/cli.js`; `bin/alto` runs it; `tsx` stays dev-only. Keeps `bin/alto-statusline`, `bin/alto-worktree`, `prompts/`, `rex/alto.lua` in `files`
- [ ] **package.json:** drop `private`, add `license`, `engines` (`node >=20.12` for `process.loadEnvFile`; runs on 24 today), `repository`, `files`
- [ ] **README:** Prerequisites (Rex beta invite + link to the waitlist first), Install (`npx @milesquarecomputerco/alto`, then `alto init`), "What alto reads and sends" (transcripts, `claude -p` facts), no-telemetry line, GIF
- [ ] **Rex setup in one step.** `alto init` (or `alto rex install`) links `rex/alto.lua` and adds the `require`, instead of three manual commands

### Phase 3: publish

- [ ] Create the `milesquarecomputerco` GitHub org (owned by my personal account) and npm org; transfer the repo (GitHub redirects the old URL)
- [ ] MIT `LICENSE`, CONTRIBUTING (personal tool; issues welcome, PRs by discussion), bug/feature issue templates, `SECURITY.md`. Contact is `hi@milesquarecomputer.co` there, in `package.json` `author` and on the org profile; commits use noreply
- [x] CI: `npm run typecheck` (+ tests if any land) on PRs
- [ ] Release: tag → GitHub Action → `npm publish`, release notes from PR titles. Homebrew tap later if asked
- [ ] Rewrite history's author email (personal Gmail) → my GitHub noreply address (`1845114+ajwaxman@users.noreply.github.com`) with `git filter-repo --mailmap`, plus `--replace-text` for the Gmail address itself: an earlier version of this doc names it in file contents. A `.mailmap` alone isn't enough: the raw commits still carry the old address. Force-push `main`, then flip the repo public. Every SHA changes, so do it with no open PRs or worktrees. New commits already use noreply (repo-level `user.email`), which always links to my personal account

Not now: keybinding remaps, themes, a docs site, Linux/Windows. Add when someone asks.

## Licensing

MIT. Dependencies (from `package-lock.json`) are all permissive: MIT, Apache-2.0 (TypeScript dev-only; `human-signals` at runtime), ISC, MIT OR CC0. No copyleft. A bundled build needs to keep the Apache-2.0 notice (esbuild's `legalComments` handles it).

## Open questions

1. **tmux backend (later).** A second terminal backend would open alto to people without a Rex invite (claude-squad's model). The `rex.ts` surface is small (new tab, split, send keys, focus, agent status), but agent status comes from Rex's OSC 7501 records, and tmux has no equivalent. A tmux backend would have to read Claude Code hooks or transcripts instead. That's a bigger project; worth its own issue

Sources: [Rex beta access](https://www.mindstudio.ai/blog/rex-terminal-pricing-access-waitlist), [Rex on Terminal Trove](https://terminaltrove.com/terminals/rex-terminal/); project links in the table.
