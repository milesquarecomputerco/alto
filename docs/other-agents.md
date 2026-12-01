# Other agents (SIDE-272 spike)

How much work it takes for alto to support Codex, Pi and OpenCode as well as it supports Claude Code. Launching already works for all three: `AGENTS` in `src/config.ts` fills `agentCommand`. What follows is everything else.

Sources: alto's code, local files (`~/.codex`, Rex's CLI), and each agent's docs as of 2026-11-28. **Unverified** marks flags or formats taken from docs or third-party code and not run here. Run `--help` before building on them.

## Summary

| Feature | Codex | Pi | OpenCode |
|---|---|---|---|
| Pane status | M: hook → OSC 7501 | M: extension → OSC 7501 | L: plugin or server API |
| Resume | S | S | M |
| Fix conflicts in place | S (all agents, one change) | S | S |
| Stats | M | M | L |
| Log sessions | S | M | L |
| Background calls | S (one pluggable command for all) | S | S |
| Setup check | XS (all agents, one change) | XS | XS |

XS < 1h · S ≈ half a day · M ≈ 1–2 days · L ≈ 3+ days, mostly because the format isn't documented.

## Pane status

alto spots an agent pane by `isClaude` (`src/names.ts`): the foreground command is `claude`, or the pane reported `app: "claude-code"` over OSC 7501. Claude Code sends OSC 7501 natively. The others don't, and Rex can't infer state: status comes only from OSC 7501 reports.

- **Detecting the pane is easy for all three:** match `process.command` against the configured agent's bin. Turns `isClaude` into `isAgent`. XS.
- **Codex:** has hooks (`~/.codex/hooks.json`): `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `Stop`, `SessionEnd` and more. A small script can map them to `working` / `blocked` (PermissionRequest) / `idle` (Stop) and write OSC 7501 to `/dev/tty`. Catches: hooks must be trusted in `/hooks` before they run, and writing to the tty from a hook is untested. `rex skill setup --agent codex` already installs a Codex hook, so Rex may ship this itself; check before building it. M.
- **Pi:** no hooks, but global extensions (`~/.pi/agent/extensions/*.ts`) auto-load and get `agent_start`, `agent_end`, `tool_call`, `session_shutdown`. Pi has no permission prompts, so `blocked` rarely applies. Writing raw OSC from an extension is unverified. M.
- **OpenCode:** Rex reports "OpenCode has no command hooks". Options: a plugin (`~/.config/opencode/plugins/`) subscribing to `session.status`, `session.idle` and `permission.asked`, if it can write to the tty; or poll its server API (`GET /api/session/active`), which needs a known port per pane. Docs describe a fast-moving architecture. L.
- **Fallback for any agent:** "agent, no status" (`SessionsTree.tsx` already has this state for Claude). Lists work; status grouping and the brief's `agent blocked` don't.

The OSC 7501 payload format isn't in `docs/rex-features.md`; get it from Rex before writing any emitter.

## Resume

`launch.ts` pins Claude's session with `--session-id <uuid>` and resumes with `claude --resume <id> [task]`. None of the others can pin an ID at launch (not documented for any). But alto doesn't need to pin: each issue has its own worktree, so the newest session in that folder is the issue's. `claudeSessionFor` already falls back to this.

- **Codex:** rollouts at `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`; the first line is `session_meta` with `id` and `cwd` (verified locally). Resume: `codex resume <id>`. Passing a prompt on resume is **unverified** (`codex exec resume <id> "…"` is documented, but that's non-interactive). Dated folders mean a scan, not a lookup. S.
- **Pi:** `~/.pi/agent/sessions/--<cwd with / → ->--/<timestamp>_<uuid>.jsonl`, same shape as Claude's. Resume: `pi --session <id|path>`; prompt alongside is **unverified**. S.
- **OpenCode:** sessions in its database (`opencode debug paths db`) or `GET /api/session?directory=…`. Resume flag (`--session`) **unverified**. M.

Store a generic `agentSession` + `agent` on `Launch` instead of `claudeSession`.

## Fix conflicts in place

`C` and auto-fix type a one-line prompt into the pane with `rex send`, which is agent-agnostic. Only two gates are Claude-specific: `isClaude(agent.block)` (`autofix.ts:32`, `App.tsx:864`) and skipping `blocked` panes. Swap to `isAgent`. Without status, alto can't tell a pane is waiting on a prompt, and typing Enter would answer it: for agents without status, send only when the user presses `C`, not on auto-fix. S.

## Stats and Log

`usage.ts` sums tokens and active time from `~/.claude/projects/**/*.jsonl`; `log.ts` reads first prompts from `~/.claude/history.jsonl`. Both bucket by cwd, so the per-agent work is a reader that yields the same `UsageBucket` and session records.

- **Codex:** usage in `token_count` events in rollouts (verified present locally; fields not mapped yet). History in `~/.codex/history.jsonl` with `session_id`, `ts` (seconds), `text` (verified). Stats M, Log S.
- **Pi:** each assistant message has `usage` (`input`, `output`, `cacheRead`, `cacheWrite`, plus `cost`), per docs. No history file: take each session's first user message. Stats M, Log M.
- **OpenCode:** a database with no documented schema; `GET /api/experimental/session/stats` exists but needs a running server. L each.

## Background model calls

Capture, brief and logs run `claude -p … --output-format json` and read `.result`. Capture also strips tools, MCP and settings for a fast single turn.

Recommendation: one `printCommand` config with `{prompt}` and `{model}`, reading plain stdout, presets per agent:

- Claude: `claude -p {prompt} --model {model}` (keep today's flags)
- Codex: `codex exec --ephemeral --skip-git-repo-check {prompt}` (`--ephemeral`, `--skip-git-repo-check` documented; final message only on stdout; model flag **unverified**)
- Pi: `pi -p --no-session --no-tools --no-extensions --model {model} {prompt}`
- OpenCode: `opencode run {prompt}` (flags **unverified**)

Not an API: it would mean an API key and SDK per provider, while everyone using alto already has an agent CLI signed in. Models in config (`captureModel` etc.) are Claude names today; they'd need to be per-agent or left to the command. S.

## Setup check

`checks.ts` runs `claude --version`. Check the configured agent's bin instead (first word of `agentCommand`), and the print command's bin if different. XS.

## Smaller Claude-only bits

- `bin/alto-statusline` is Claude's status line. Codex has `/statusline` items but no command hook; Pi extensions can `setStatus`. Skip for now.
- UI copy says "Claude" in several places (`c` filter, "Reading Claude transcripts…", Settings/Init notes). XS once the rest lands.
- Worktrees under `.claude/worktrees/` are just a path; fine for any agent.

## Recommendation

Build it, in this order, behind an `Agent` adapter in `src/agents.ts` (bin, resume command, session finder, transcript reader, print preset), with Claude as the first adapter:

1. **Agent-agnostic basics (~1 day):** `isAgent`, setup check, conflict fix, `printCommand`. Everything works with any agent except status and history.
2. **Resume for Codex and Pi (~1 day):** newest-session-in-worktree lookup per adapter.
3. **Status for Codex (~1–2 days):** a hook script `alto init` offers to install. Check first whether Rex's own Codex hook already reports status. Then Pi via an extension.
4. **Stats and Log for Codex, then Pi (~2–3 days).**

Skip OpenCode beyond step 1 until its storage and plugin APIs settle; it's the most work and the least documented.
