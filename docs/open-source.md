# Open-sourcing alto

What's between today's repo and a public one. Audited 2026-11-08 at `be70275` (65 commits). Nothing here is decided yet.

**Short version:** no secrets anywhere in history, and dependencies are all permissive. The real work is onboarding: the defaults are my setup, and alto assumes Rex, `gh`, Claude Code with a Linear MCP, and macOS. Rex being in beta may be the deciding factor.

## Security

Clean:

- **Secrets:** none in any commit. `LINEAR_API_KEY` lives in `~/.config/alto/.env`; the README only ever showed `lin_api_…`.
- **Authors:** one identity, `Adam Waxman <1845114+ajwaxman@users.noreply.github.com>`, in all 65 commits. Public once pushed; fine if that email is OK to expose, else rewrite to the GitHub noreply address before the first push.
- **Stray gitlink:** `.claude/worktrees/side-2` was committed as a submodule pointer in `40f8fa9` and removed in `a92e2cd`. Harmless (just a SHA), no cleanup needed.

Personal data in tracked files (no history rewrite needed; fix forward):

| Where | What |
|---|---|
| `src/config.ts:56-69` | `DEFAULT_CONFIG` holds my 8 projects, repo paths under `~/Projects/personal`, `nycjazz.guide` GSC property, and `guidelines` paths into my agent-kit. Written to every new user's config on first run |
| `src/brief.ts:91-132` | Brief prompt is written for me ("my side projects", Thompson/Newport/Allen/Levine voice, Harbor example) |
| `src/cleanup.ts:63`, `src/stats.ts:69`, README, `docs/issue-sessions.md` | `awaxman11/…` branch examples; issue-sessions also lists my repos (therapist-site, adam-portfolio…) |
| `docs/decisions.md` | Mentions adam-portfolio, compares against jdsimcoe's w0rk. Fine to keep, or trim |

What alto writes locally (all under the user's home, nothing sent anywhere except Linear/GitHub/Claude calls):

- `~/.config/alto/config.json`, `.env`
- `~/.local/state/alto/`: `state.json` (launch records), `briefs/`, `logs/` (daily facts + Claude-written logs), `usage-cache.json`
- Reads `~/.claude/projects/**/*.jsonl` and `~/.claude/history.jsonl` (Stats, Log); worth calling out in the README since it reads every Claude Code prompt
- Sends Linear/GitHub/git facts to `claude -p` for the brief, log and capture

## Onboarding

Blocking for anyone but me:

- [ ] **Empty default config.** Replace `DEFAULT_CONFIG.projects` and `guidelines` with `[]`, ship a `config.example.json`, and show a "no projects configured" state instead of an empty list
- [ ] **`alto init`** (or first-run prompt): list Linear teams/projects via the API, ask for repo paths, write the config
- [ ] **Rex is required.** Launching, agent status, the Sessions tab and `rex/alto.lua` all go through Rex. Need to confirm Rex is publicly available (it's Beta 0.1.0); if not, alto is unusable to others no matter what else is fixed
- [ ] **Launch prompt assumes my CLAUDE.md.** `Work on <ID>` only works because my global instructions tell Claude how to read the issue, set status, branch and open a PR, and I have the Linear MCP. Either document this as a prerequisite or make the prompt self-contained (config-driven template is already half there via `agentCommand`)
- [ ] **Neutral brief prompt.** Make the voice/persona configurable or default to plain

Should fix:

- [ ] **Prerequisites section** in README: Node 24 (what it runs on; `process.loadEnvFile` needs ≥ 20.12), Rex with Remote Control on, `gh` logged in, `claude` on PATH, Linear personal API key
- [ ] **Optional features degrade quietly:** GSC (claude-seo plugin path is hardcoded in `src/seo.ts:9`), Log/Stats if no transcripts. Mostly already true; check the error text
- [ ] **macOS only:** `open` in `src/ui/App.tsx:613-683`. State it, or swap for a cross-platform opener. Rex is macOS anyway
- [ ] **Default branch:** falls back to `origin/main` (`src/launch.ts:18`). Fine
- [ ] **Screenshot/GIF** at the top of the README
- [ ] **No tests or CI.** At least `npm run typecheck` in a GitHub Action

## Logistics

- **Visibility:** flip `alto` to public on GitHub after the above lands. Linear issue IDs in commit messages (SIDE-xx, HAR-xx) are harmless but visible
- **Issues/PRs:** say up front it's a personal tool: issues welcome, PRs by discussion first. Could disable PRs until there's interest
- **Versioning:** `0.x`, tag releases from `main`, changelog from PR titles
- **npm publish:** not yet. `bin/alto` runs `node_modules/.bin/tsx` from the repo, and `tsx` is a devDependency, so a published package would break. Options: move `tsx` to `dependencies`, or add a build step (esbuild → one `dist/cli.js`). Also drop `"private": true`, add `files`, `engines`, `repository`. `alto` is taken on npm (0.0.1 by someone else), so it would be `@awaxman11/alto` or a new name. Until then, `git clone` + `npm install` + symlink is enough
- **Rex Lua (`rex/alto.lua`):** binds `cmd+p` and `cmd+enter` over app shortcuts. Document, or make optional

## Licensing

- **License:** MIT is the obvious fit (matches nearly every dependency, no patent concerns). Add `LICENSE` and `"license": "MIT"` in `package.json`
- **Dependencies (all permissive, from `package-lock.json`):** 90 MIT, 22 Apache-2.0 (TypeScript, dev only; `human-signals` at runtime), 3 ISC (`signal-exit`), 1 MIT OR CC0 (`type-fest`). No copyleft. Apache-2.0 at runtime only requires keeping its notice if we bundle
- **Third-party integrations:** claude-seo is invoked as an external script, not vendored. No license impact

## Open questions

1. Is Rex publicly available, or planned to be? This decides whether open-sourcing is worth it now
2. Expose `1845114+ajwaxman@users.noreply.github.com` in history, or rewrite to noreply first?
3. Self-contained launch prompt vs "bring your own CLAUDE.md"?
