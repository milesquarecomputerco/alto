# Onboarding, step by step

First-run setup (`alto init`) as a new user sees it, in order. Baseline for the onboarding redesign (SIDE-249).

Captured 2026-11-27 at `8d44138` in a clean HOME (as in [clean-room.md](clean-room.md)): API key path, only `ALT / Alto Demo` picked, `~/Projects/alto-demo` cloned beforehand. 110×32 terminal.

## 1. Connect

Prerequisite checks run, then Linear asks for a connection method.

![Connect: checks and method choice](onboarding/01-connect.png)

### Prerequisite checks

The shot above has everything installed. What a new user may see instead (faked with stub commands on PATH):

Nothing installed. Required checks are ✗, `gh` is a warning (`!`). Setup still continues to Linear: no check blocks it.

![Checks: tools missing](onboarding/01a-checks-missing.png)

Installed but not ready: Rex's Remote Control off, `gh` signed out.

![Checks: Rex off, gh signed out](onboarding/01b-checks-not-ready.png)

Node older than 20.12: alto crashes on load (Node 16.17 shown), so the Node check's "needs 20.12 or newer" never shows.

![Node 16: crash](onboarding/01c-node-16.png)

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

Agent presets, each marked installed (✓, with its path) or not. Preselects the configured one, else the first installed (Claude Code first). A custom `agentCommand` already in config.json gets its own row. Captured later, at SIDE-248, with Claude Code and OpenCode on PATH.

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
