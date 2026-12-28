# Architecture

How alto ties Linear, Rex and Claude Code together, where each piece of behavior lives, and where to change it.

alto is a local terminal UI (TypeScript, Ink) running in a Rex pane. It owns very little state of its own: Linear holds the work, git holds the code, Rex holds the panes, and Claude Code does the work. alto polls each one and acts on what changes.

```mermaid
flowchart LR
  subgraph Mac
    alto["alto (Ink TUI in a Rex pane)"]
    rex["Rex: sessions, tabs, panes"]
    agent["Claude Code agent, one per issue"]
    git["git worktree per issue"]
    state[("~/.local/state/alto")]
  end
  linear["Linear"]
  gh["GitHub (via gh)"]

  alto -- "rex CLI: open tabs, type commands, read pane status" --> rex
  rex -- "runs" --> agent
  agent -- "OSC 7501 status" --> rex
  agent -- "commits, push, PR" --> git --> gh
  alto -- "GraphQL, or MCP with alto login" --> linear
  gh -- "Linear's GitHub integration: In Review, Done" --> linear
  alto -- "PRs, merges" --> gh
  alto <--> state
```

## Who owns what

| Piece | Owns | alto talks to it through |
|---|---|---|
| **Linear** | The work: issues, statuses, branch names, PR links | [`src/linear.ts`](../src/linear.ts) (GraphQL with `LINEAR_API_KEY`), else [`src/linear-mcp.ts`](../src/linear-mcp.ts) (`alto login`) |
| **Rex** | Sessions (one per project), tabs and panes, agent status from OSC 7501 | [`src/rex.ts`](../src/rex.ts), shelling out to `rex … --json`; [`rex/alto.lua`](../rex/alto.lua) for Rex keys |
| **Claude Code** | Doing the issue: code, commits, PR | A command typed into a Rex pane (`agentCommand`), plus `claude -p` for capture, the brief, logs and feedback |
| **git** | One worktree and branch per issue | [`bin/alto-worktree`](../bin/alto-worktree), [`src/launch.ts`](../src/launch.ts), [`src/cleanup.ts`](../src/cleanup.ts) |
| **GitHub** | PRs, checks, merges | [`src/github.ts`](../src/github.ts), shelling out to `gh` |
| **alto** | Which pane runs which issue, pauses, one-time flags | [`src/state.ts`](../src/state.ts) → `~/.local/state/alto/state.json` |

The agent never needs Linear access: the launch prompt carries the issue's title, URL, description and comments, and the branch name links its PR back.

## Task lifecycle

| Step | What happens | Code |
|---|---|---|
| **Capture** | `n`: `claude -p` (`captureModel`, no tools) turns a note into issue drafts; alto files them in Linear. `tab` or `captureAutoStart` also launches them | [`src/capture.ts`](../src/capture.ts), [`prompts/capture.md`](../prompts/capture.md) |
| **Worktree** | `enter`: adds `.claude/worktrees/` to `.git/info/exclude`. The new tab runs `bin/alto-worktree`, which fetches two branches and checks out `<repo>/.claude/worktrees/<id>` on the issue's branch, then the project's `setup` | `launch()` in [`src/launch.ts`](../src/launch.ts) |
| **Launch** | Opens a tab (or split) in the project's Rex session, labels the pane with the issue ID, types `agentCommand` with the launch prompt and a pinned `--session-id`, records the launch, moves the issue to In Progress | `launch()`, `openAgentPane()` in [`src/launch.ts`](../src/launch.ts) |
| **Status** | Every 3s alto snapshots Rex. A pane is the issue's agent by its launch record or its `ABC-12` label; its state (`working`, `blocked`, `idle`…) is what Claude reported over OSC 7501 | `snapshot()` in [`src/rex.ts`](../src/rex.ts), `agentsByIssue()` in [`src/ui/App.tsx`](../src/ui/App.tsx) |
| **PR** | The agent pushes and opens a PR titled with the ID ([`prompts/workflow.md`](../prompts/workflow.md)). Linear's GitHub integration moves the issue to In Review, then Done on merge. alto only reads this. Optional: `autoOpenReview`, `autoFixConflicts`, `M` to merge. With `"land": "local"`: no PR ([`prompts/workflow-local.md`](../prompts/workflow-local.md)); `M` rebases onto the local default branch and marks the issue Done | [`src/autoreview.ts`](../src/autoreview.ts), [`src/autofix.ts`](../src/autofix.ts), [`src/github.ts`](../src/github.ts), [`src/land.ts`](../src/land.ts) |
| **Cleanup** | Issue Done or Canceled → its pane closes (`teardown` runs). Every 5 min, worktrees of finished issues with nothing open, uncommitted or unmerged are removed with their branches. `X` and `W` do it by hand | [`src/autoclose.ts`](../src/autoclose.ts), [`src/cleanup.ts`](../src/cleanup.ts) |
| **Resume** | `enter` on a finished or paused issue runs `claude --resume <session>`, rebuilding the worktree if it was removed | `resume()` in [`src/launch.ts`](../src/launch.ts) |

Variants: `worktrees: false` works in the main checkout (`launch-checkout` prompt), a plain folder has no git at all (`launch-folder`), and a folder of repos runs the agent in the folder, which calls `alto worktree <repo>` before changing a repo (`launch-repos`).

### Captain

`0` opens one Claude Code session outside any issue: `openCaptain()` in [`src/captain.ts`](../src/captain.ts), found again by its pane label. It relays between you and the agents with a short list of `alto` verbs ([`prompts/captain.md`](../prompts/captain.md)). The limit is in its flags, not the prompt: an allow list, a `PermissionRequest` hook that refuses every other command, and no user settings or MCP servers. `alto file` and `alto launch` are on the list; since it can't limit flags, the captain's pane sets `ALTO_CAPTAIN`, which makes `alto launch` refuse `--task` and stay in the background.

Agents' `AskUserQuestion` prompts reach it through [`src/questions.ts`](../src/questions.ts). Agents start with a `PermissionRequest` hook (`--settings`, so not in your global settings) that writes the question to `~/.local/state/alto/questions/` and waits. The captain keeps `alto questions --wait` running in the background; it exits when a question arrives, which wakes the captain. `alto answer` leaves the answer for the hook, which gives it to Claude. Claude doesn't tell the hook when the tab answers first, so the hook watches the transcript for the result.

PRs reach it the same way, through [`src/reviews.ts`](../src/reviews.ts): `alto reviews --wait` polls GitHub every minute and exits when a settled agent's PR passes checks with no conflicts, once per head commit (`reviewsOffered` in `state.json`). `alto review` opens it in a split labeled `PR · <issue>`, which is how `cmd+shift+o` in [`rex/alto.lua`](../rex/alto.lua) knows the agent to jump to. `cmd+shift+m` there runs `alto merge-review`, which merges the PR recorded as `captainReview` in `state.json` and opens the next ready one. The captain's allow list leaves it out, and `alto reviews --json` reports the PR now `open`, since it changes without the captain. `autoOpenReview` does nothing while a captain is open.

Everything else an agent can stop on comes through [`src/needs.ts`](../src/needs.ts): `alto needs --wait` reads agent states from Rex every 15 seconds, and their PRs from GitHub when one has stopped. It exits on an open prompt, an error, a PR with failing checks or conflicts, or a turn that ended with no PR out. Each is reported once, keyed on the time of the agent's last transcript turn (`needsReported` in `state.json`), and only after it has lasted a while, since you may be answering in the tab. It also exits when `alto merge-review` merges the last ready PR, so the captain can suggest what to start next.

### Background loops

All run inside the TUI process, set up in [`src/ui/App.tsx`](../src/ui/App.tsx). Nothing runs when alto is closed.

| Every | Does |
|---|---|
| 3s | Rex snapshot: panes, agent status |
| 10s (30s on MCP) | Checks open agents' issues; closes finished ones |
| 60s | Linear issue list; then auto-close, auto-open review, auto-fix conflicts; on the day's first poll, missing logs |
| 5 min (on a Linear poll) | Worktree cleanup |
| 15s | Dev-server ports, for `linctl` projects |

## Where things live

| What | Built-in | Your override |
|---|---|---|
| Prompts sent to agents and `claude -p` | [`prompts/*.md`](../prompts) | `~/.config/alto/prompts/<same name>.md`, read on each use ([`src/prompts.ts`](../src/prompts.ts)) |
| Settings and defaults | `DEFAULT_CONFIG` in [`src/config.ts`](../src/config.ts), validated by [`config.schema.json`](../config.schema.json) | `~/.config/alto/config.json` |
| Linear credentials | | `~/.config/alto/.env` (`LINEAR_API_KEY`), or the Keychain (`alto login`) |
| Launches, pauses, one-time flags | | `~/.local/state/alto/state.json` |
| Logs, brief, usage cache | | `~/.local/state/alto/` |
| Rex keys (`ctrl+0`, `cmd+t`, `cmd+shift+…`) | [`rex/alto.lua`](../rex/alto.lua) | Symlinked into `~/.config/rex/`; reads `config.json` and `state.json` directly |
| CLI entry and subcommands (`init`, `doctor`, `log`, `worktree`, `preview`, `login`…) | [`src/cli.tsx`](../src/cli.tsx) | |
| Headless verbs for scripts and agents (`agents`, `ls`, `send`, `launch`, `pause`, `resume`, `close`, `merge`, `tail`, `project`, `captain`, `questions`, `answer`, `reviews`, `review`, `needs`) | [`src/headless.ts`](../src/headless.ts) | |
| Claude Code status line hint | [`bin/alto-statusline`](../bin/alto-statusline) | Call it from your own status line script |

## Customizing

Three tiers. Prefer the first; the last is a fork.

### 1. Supported: config and prompts

These are meant to be changed and are kept working. Details in the [README](../README.md#customizing).

| To change | Use |
|---|---|
| What the agent is told | Copy a prompt to `~/.config/alto/prompts/` (`launch`, `workflow`, `workflow-style`…) |
| How issues are worked and filed | `linearStyle`: `"alto"`, `"none"` or `{ "file": "…" }`; `guidelines` for capture |
| Worktree bootstrap and shutdown | Per project `setup` and `teardown` |
| No worktrees, or no git | Per project `worktrees: false`, or point `repo` at a plain folder or a folder of repos |
| Numbers in the Today brief | Per project `briefCommands` |
| Automations | `autoCloseDone`, `cleanWorktrees`, `staleWorktreeDays`, `autoLog`, `autoOpenReview`, `autoFixConflicts` |
| Models for background calls | `captureModel`, `briefModel`, `logModel` |
| A Claude CLI elsewhere or wrapped | `claudePath` |
| Where feedback goes | `feedback` (your Linear) or `feedbackUrl` (`false` turns it off) |
| Rex keys back to alto | `homeKeys` |

### 2. Experimental: other agents

`agentCommand` runs any CLI that takes a prompt (`{prompt}`). Presets for Codex, Pi, OpenCode and Antigravity are in `AGENTS` ([`src/config.ts`](../src/config.ts)). Launching works; pane status, resume, `C`, auto-fix and Stats don't, since they depend on Claude Code's OSC 7501 reports, `--session-id` and transcripts. Capture, the brief and logs still run `claude -p`. [Other agents](other-agents.md) costs out the rest.

### 3. Forks: replacing a component

Nothing here is a plugin API; each is a module boundary that a fork can swap. No promise to keep them stable.

- **Another issue tracker.** Implement the functions exported from [`src/linear.ts`](../src/linear.ts) (`fetchIssues`, `fetchIssueDetail`, `markInProgress`, `fetchStateTypes`, `createIssue`…) returning its `Issue` type. [`src/linear-mcp.ts`](../src/linear-mcp.ts) is a second implementation of the same set, switched by `viaMcp()`; copy that pattern. Issues need a `branchName`: it names the worktree's branch and links the PR. Auto-close relies on the tracker moving issues to Done on merge.
- **Another terminal or multiplexer.** Replace [`src/rex.ts`](../src/rex.ts): `snapshot`, `ensureSession`, `newTab`, `splitBeside`, `runInBlock`, `jumpTo`, `closeBlock`. Agent status comes from `RexBlock.status`; without an equivalent, panes show "no status". [`rex/alto.lua`](../rex/alto.lua) has no counterpart outside Rex.
- **Another agent, fully.** Start at `isClaude` ([`src/names.ts`](../src/names.ts)), `claudeCommand` and `claudeSessionFor` ([`src/launch.ts`](../src/launch.ts)), the transcript readers ([`src/usage.ts`](../src/usage.ts), [`src/log.ts`](../src/log.ts)) and the `claude -p` calls ([`src/capture.ts`](../src/capture.ts), [`src/brief.ts`](../src/brief.ts), [`src/log.ts`](../src/log.ts), [`src/feedback.ts`](../src/feedback.ts)). [Other agents](other-agents.md) proposes an `Agent` adapter for this.
- **Another code host.** [`src/github.ts`](../src/github.ts) wraps `gh` for PR lists and merges. Linear's PR links (`prUrls`) and Linear's own GitHub integration also assume GitHub.
- **A different lifecycle.** Worktree paths and branch selection: `worktreePath()` in [`src/launch.ts`](../src/launch.ts) and [`bin/alto-worktree`](../bin/alto-worktree). What cleanup keeps: [`src/cleanup.ts`](../src/cleanup.ts). Poll intervals and which automations run on each poll: the constants and `refreshIssues` in [`src/ui/App.tsx`](../src/ui/App.tsx).

## Supported stack

macOS, Rex, Claude Code, Linear, git and `gh`. Everything else above, including the other agents and `linctl`, is experimental or a fork. See [CONTRIBUTING](../CONTRIBUTING.md).
