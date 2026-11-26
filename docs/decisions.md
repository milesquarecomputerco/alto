# Decisions

## What to build (vs. jdsimcoe's w0rk)

| w0rk feature | alto | Why |
|---|---|---|
| Issues tab (Linear) | **v1** | Linear is the source of truth; this is the core |
| Launch agent in tab/split with context handoff | **v1** | Enter = tab in the project's session; `S` = split beside alto |
| Agents tab with live status | **v1**, as a column on issues and sessions | Claude reports status to Rex natively (OSC 7501) |
| Rex navigation | **v1** (alto-only) | Sessions tree, `g` palette, `p`+digit, `ctrl+0` home |
| Repos tab | v2 | Worktrees per project, with cleanup after merge |
| Builds (Vercel) | v2 | Show the preview URL and status on issues with a PR |
| Skills picker / multi-context compose | v2 | Attach agent-kit skills or extra context to the launch prompt |
| "Today" brief | **v1.1**, Linear + GitHub | Like Dia's Thursday Brief. Gmail and an AI-written summary (`@ai-sdk/tui`) still v2 |
| Notion, v0, Codex/Cursor/fx | Skip | Not in the personal stack |

## Choices

- **Name:** alto, an anglicized Aalto. It's also a jazz nod (alto sax) and a reference to the Xerox Alto.
- **Stack:** TypeScript + Ink on Node 24 via `tsx`. The UI is React, which matches the rest of the stack.
- **`@linear/sdk`, not the Linear MCP:** the MCP is built for agents. alto uses one GraphQL query for the list and `issueUpdate` for status. Launched Claude sessions still use the MCP.
- **MCP as a fallback, beside GraphQL:** some workspaces block personal API keys, but Linear's MCP sign-in needs no setup (dynamic client registration). With no `LINEAR_API_KEY`, `src/linear-mcp.ts` implements the same functions over MCP tools. Kept beside GraphQL rather than replacing it: the MCP lacks manual sort order, status colors and PR attachments, and its tools aren't a versioned API. A registered OAuth app (SIDE-79) would keep the full GraphQL path, but needs workspace admin approval.
- **Rex via the CLI (`rex … --json`), not a socket client:** the CLI is stable and documented, and each call takes about 25 ms.
- **Status by polling (3s):** simple and robust. `rex events --json` can replace it later.
- **Linear by polling (60s), not webhooks** (SIDE-167): webhooks need a workspace admin and a public HTTPS URL. A local TUI has neither without a tunnel, and the MCP path exists for workspaces where you aren't an admin. A sleeping Mac also misses deliveries, so a catch-up poll stays either way. GraphQL subscriptions (`issueUpdated`, `pullRequestUpdated`) are in the SDK schema, but their filters are marked internal and the transport is undocumented. Polling costs one query a minute; the lag that mattered, a merged PR's agent staying open, is covered by a fast check of just the open agents' issues.
- **Agent opens a shell, then gets `claude …` typed in:** when Claude exits you're left at a shell in the worktree, not a closed tab.
- **Panes are labeled with the issue ID**, so alto finds agents even without its own launch record.
- **`worktrees: false`** per project: agents edit the main checkout.
- **Today brief is plain data, no LLM:** sections ordered by urgency are already scannable. PRs come from `gh api graphql` (no token to manage), scoped to configured repos' remotes, and polled only while the tab is open.
- **Auto-close checks open agents' issues every 10s** (SIDE-167), between full 60s polls, so a merge from anywhere closes its agent in seconds. It costs nothing with no agents open, and the full poll still only checks issues that left the active list. The MCP path makes one call per agent, so it checks every 30s. It's one batched query with aliases; one unknown ID fails the batch, so it falls back to one query per ID.
- **Resume by pinned session ID:** `claude --session-id <uuid>` at launch, then `claude --resume <uuid>` from the same cwd (Claude looks up sessions by folder). Older launches fall back to the newest conversation in the issue's worktree.
- **Log facts in code, prose by `claude -p`:** like the brief, but the raw facts are saved per day so logs can be rewritten. Finished days are gathered once (`gatheredAt` after the day's end); a failed source leaves the day non-final so it's retried.
- **Sign-off pace is computed in code:** today's counts against the 7 days before (average, best, rank) go into the prompt as text, so the model words the comparison but never does the math. The eight days come from one ranged facts pass; tokens and time from `scanUsage`. A signed-off log is marked `editorial` in its footer comment so rewrites keep the style.
- **Rollups read day facts, not daily logs:** one model call per week or month, no summary-of-a-summary drift, and no need to write 30 daily logs before a month.
- **One ranged fetch per source:** GitHub search allows ~30 calls a minute, so a week or month is one `gh` call split into days in code.
- **Claude sessions from `history.jsonl`:** one line per interactive prompt with project, session and time. Print-mode calls (alto's own brief, capture, log) aren't recorded, so they stay out of the log.
- **Worktree cleanup checks "merged" via `gh` first:** squash-merges leave the branch's commits unreachable from `main`, so git alone would call them unmerged. Without a merged PR, the branch must have no commits that origin's default branch lacks. The removal runs `worktree remove --force` only after checking for uncommitted files (ignoring the `node_modules` symlink).
- **Resume rebuilds removed worktrees** at the same path, detached at origin's default branch, because Claude finds sessions by folder. Cleanup then doesn't need a waiting period to keep issues resumable.
- **Stats from transcripts, not an API:** Claude's JSONL transcripts already have `usage`, timestamps, `cwd` and `gitBranch` per message. `src/usage.ts` keeps raw day × folder × branch buckets, cached per file. The Log uses `history.jsonl` instead, which has prompts but no token usage. Each response is written once per content block with the same usage, so records are deduped by `requestId`. Subagent transcripts count for tokens but not time, since they overlap their parent.
- **Stats layout, picked from a prototype:** totals, a daily chart stacked by project, then a table by issue or project. Rejected: a plain list with token bars (no trend), four small charts at once (no breakdown), and a project × day heatmap (no exact values).
- **Stats colors:** One Dark for the chart, ordered so its orange and green (alike with deuteranopia) never stack together; checked with the dataviz palette validator. Table bars are one color (One Dark cyan) since they show one measure. Rejected: Tokyo Night (close second), Catppuccin and Nord (fail colorblind checks), per-project bar colors (noisy).
- **Quick capture is one tool-less model call, not an agent:** the agent version (Linear MCP: search, create, reply) took 10-20s. Now alto searches open issues and creates via `@linear/sdk`; Claude gets the built-in workflow (`prompts/workflow.md`) and any `guidelines` files inlined, plus the search hits, and returns JSON. ~3s. `claude -p` runs with no tools, MCP, skills or user settings, and stdin closed (otherwise it waits 3s for piped input).
- **cmd+t is rebound in `alto.lua`:** Rex has no per-session default folder, so new tabs ignore the project. The Lua action looks up the session's repo in alto's `config.json` and creates the tab with that `cwd`; sessions not in the config fall back to the app's `client.tab.new`.
- **Pause is local, not a Linear status:** statuses belong to each team (three here), so a "Paused" status would have to be added to each, and the MCP fallback can't create statuses. Pausing is about what's on screen, not the issue's progress. It lives in `state.json` beside the launch records, and resuming reuses the pinned `--session-id`.
- **Issue shortcuts are Rex key bindings, not a TUI or status line:** a companion pane costs space on every tab, and the status line can't take keys. The Lua actions find the issue from the focused pane's label and alto's `state.json`; lazygit opens in a floating layer. Details in [Issue sessions](issue-sessions.md).
- **Compact layout below 70 content columns** (SIDE-121): for Rex on a phone (~45 cols). Issues and Sessions rows drop to ID or pane name, title and agent icon, and the header to one line. The footer shows what the rows dropped, so no new panel. Today, Log, Stats and the overlays keep the 60-col floor.
- **Settings tab writes `config.json`, not a separate file:** one place to edit by hand or from the tab. Saves merge into the file as written, so defaults aren't frozen into it. The agent setting is stored as `agentCommand` (presets matched by exact command), so older configs keep working and a hand-written command shows as Custom.
- **Linear review URLs from `pullRequests`:** Linear's review page is `/review/<title-slug>-<slugId>` (the title part is optional), and `slugId` isn't in issue attachments. The `pullRequests` query has it as `appUrl` but is hidden from schema introspection, so alto filters by PR number, matches the GitHub URL, and falls back to GitHub on any miss or error.
- **No Greptile option:** its docs and changelog give no URL for a single PR, only the dashboard.
- **Neutral defaults, personal setup in config and prompt files** (SIDE-42): the shipped default has no projects or guidelines and a plain brief voice. A built-in `prompts/workflow.md` tells agents and capture how to work and file Linear issues, so `Work on <ID>` doesn't depend on a global CLAUDE.md. First run writes only `projects`; other settings stay defaults in code so improved defaults reach existing configs.
- **`briefCommands`, not Search Console in core:** a shell command per project whose output goes into the brief's facts covers traffic, signups or anything else, without alto knowing about a particular plugin or API.
