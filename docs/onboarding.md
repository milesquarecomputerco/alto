# Onboarding, step by step

First-run setup (`alto init`) as a new user sees it, in order.

## Guided first run (SIDE-249)

Captured 2026-11-27 in the clean room (`scripts/clean-room`), real Linear workspace, `ALT / Kettle & Comet` and `ALT / Lull` picked, 110-column terminal. Up to six counted steps: Rex shortcuts only when they aren't installed, and a rerun skips the welcome and the first agent.

![Welcome](onboarding/guided/1-welcome.png)

Connect looks as below (all checks passing) and moves on by itself once Linear is connected.

![Choose projects](onboarding/guided/2-pick.png)

Each repo says how it was found: PR links, folder name, or the repo's own title (the first heading of its README.md, CLAUDE.md or AGENTS.md).

![Repos](onboarding/guided/3-repos.png)

A repo it can't find: type a path (`tab` completes), or `c` to clone the one its PRs came from.

![Repo not found](onboarding/guided/3b-repos-missing.png)

![Path completed](onboarding/guided/3c-repos-completed.png)

Claude Code is the supported agent; the others are marked experimental (recaptured at SIDE-271).

![Choose your agent](onboarding/guided/4-agent.png)

![Rex shortcuts](onboarding/guided/5-keys.png)

![Start your first agent](onboarding/guided/6-first.png)

## Before the redesign

The baseline below, from before SIDE-249, except the prerequisite checks.


Captured 2026-11-27 at `8d44138` in a clean HOME (as in [clean-room.md](clean-room.md)): API key path, only `ALT / Alto Demo` picked, `~/Projects/alto-demo` cloned beforehand. 110×32 terminal.

## 1. Connect

Prerequisite checks run. All passing, they stay one line and Linear asks for a connection method. (Checks updated in SIDE-249; later shots still show the old check list.)

![Connect: checks and method choice](onboarding/01-connect.png)

### Prerequisite checks

When one fails, a check screen opens first (faked with stub commands on PATH). Required ones (✗) block setup; each failure shows one fix command, and `enter` runs the selected one in the terminal, then setup reopens. Checks rerun every 2s, and the screen moves on by itself once they pass.

Nothing installed:

![Checks: tools missing](onboarding/01a-checks-missing.png)

Installed but not ready: Rex's Remote Control off, `gh` signed out. Rex flips to ✓ within 2s of turning it on.

![Checks: Rex off, gh signed out](onboarding/01b-checks-not-ready.png)

Only optional ones left: `s` skips them for now. The done screen, Settings and `alto doctor` remind you.

![Checks: only gh left](onboarding/01d-checks-optional.png)

Node older than 20.12: `bin/alto` stops before loading (it used to crash with a `SyntaxError`).

![Node 16](onboarding/01c-node-16.png)

### Connect method

The other method, browser sign-in through Linear's MCP:

![Connect: browser sign-in highlighted](onboarding/02-connect-browser.png)

API key chosen:

![API key field, empty](onboarding/03-api-key.png)

![API key field, pasted](onboarding/04-api-key-pasted.png)

Key accepted. A "Loading your teams and issues…" line shows briefly after enter (not captured).

![Connected](onboarding/05-connected.png)

## 2. Pick

Suggested from issues assigned to you; ones with open issues are preselected.

![Pick: recommended](onboarding/06-pick.png)

`tab`: every team and project in the workspace.

![Pick: browse all](onboarding/07-pick-browse.png)

`/`: search.

![Pick: search](onboarding/08-pick-search.png)

Everything but `ALT / Alto Demo` deselected:

![Pick: one selected](onboarding/09-pick-chosen.png)

## 3. Repos

Repo and Rex session for each pick, suggested from `~/Projects`.

![Repos](onboarding/10-repos.png)

## 4. Agent

Agent presets, each marked installed (with its path) or not. Claude Code is the supported agent; the others are marked experimental (SIDE-271). Preselects the configured one, else Claude Code. A custom `agentCommand` already in config.json gets its own row. Recaptured at SIDE-271 with Codex picked, Claude Code and OpenCode on PATH.

![Agent](onboarding/10a-agent.png)

## 5. Review

The `projects` (and `agentCommand`, unless Claude Code) that will be written to config.json.

![Review](onboarding/11-review.png)

## 6. Rex keys

Asked only when they aren't installed. Skipped (`n`) here.

![Rex keybindings](onboarding/12-rex.png)

## 7. Done

![Done](onboarding/13-done.png)

## 8. First launch

`alto` after setup. Issues lists all 25 issues assigned to me across teams, not just the one picked project.

![First launch](onboarding/14-first-launch.png)
