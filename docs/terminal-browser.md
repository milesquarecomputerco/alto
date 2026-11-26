# terminal-browser

What [terminal-browser](https://github.com/zenbu-labs/terminal-browser) could do for alto (SIDE-169). Read from its README and source at v0.15.9; `open --split` tried live in Rex with v0.16.3.

## What it is

Chromium (Electron offscreen rendering) drawn in a terminal pane with the kitty graphics protocol. Rex is supported out of the box: its built-in Rex driver (`pixel/.../terminals/rex.ts`) splits, focuses and types into panes through the `rex` CLI.

| Command | Use |
|---|---|
| `terminal-browser open <url> --split right --size 0.5` | Browser in a new pane beside the caller |
| `terminal-browser new-tab <url>` | Tab in this Rex tab's browser; opens one if there's none |
| `terminal-browser ls --json` | Browsers and tabs, with CDP ports and pane IDs |
| `terminal-browser action -- <agent-browser cmd>` | Agent drives the open page (`snapshot`, `click @e14`, `eval`) |
| `ctrl+g` in the browser | Pick an element and send it to the agent pane |

- **Persistent profile:** cookies live in a fixed `userData` dir under app data, so signing in to Linear once should stick. Signing in worked in a Rex split and stayed signed in after the browser closed. Several browsers at once share one daemon.
- **Claude Code plugin:** `/browser` draws the browser inside Claude Code itself. Needs experimental function hooks (`CLAUDE_CODE_ENABLE_FUNCTION_HOOKS`) and unicode placeholders; the README lists ghostty and kitty, not Rex. Tried in Rex: `/browser` didn't work well; a pane split did.
- **Page zoom follows cell size:** when a pane's cell size changes, terminal-browser scales page zoom by the same ratio. Rex panes start at 80x24 with 8x16 cells until a client shows them, so a browser opened in an unseen pane jumps to 200%+ (SIDE-187). A pane in a tab the client has shown before can get an owner while still 80x24, so alto's splits wait until a client has requested a size (SIDE-223).
- **Zoom sticks per site:** Chromium saves each site's zoom in the profile's `Preferences` (`per_host_zoom_levels`), so one bad open leaves every later page on that site zoomed, across restarts. Press `cmd+0` on the site to reset it.
- **Costs:** telemetry on by default (`terminal-browser config set telemetry.usage off`), a background Swift app reads OS input events, and it's an Electron process per machine.

## Opening the PR in Linear when it's ready

Yes, and alto already has the pieces: `linearReviewUrl` (`src/linear.ts`) turns a GitHub PR into Linear's review page, and `splitBeside` / `runInBlock` (`src/rex.ts`) put a command in a pane next to the agent.

Two ways to trigger it:

1. **alto watches (recommended).** On its poll, when a launched issue gains a PR and `linearReviewUrl` resolves (Linear has synced it), split beside the agent pane and run `terminal-browser open <reviewUrl>`. Once per PR, recorded in `state.json`. Waiting for the review URL avoids the GitHub fallback `openPr` hits today when Linear lags.
2. **Agent opens it.** The `pr` skill ends with `terminal-browser open <url> --split right`. Simpler, but the agent has to look up Linear's review URL itself (not in the public API) and it only works for skills that remember to do it.

`terminal-browser open --split` splits next to the pane that runs it. alto runs in its own tab, so it makes the split in the agent's session tab with `rex` (as it does for lazygit) and runs `open` (no `--split`) inside it.

"Ready" needs a definition: PR opened (issue moves to In Review), non-draft, or checks green. alto's GitHub fetch already has `isDraft`; CI status would need adding.

## Other uses

- **PR in a split:** built. `prTarget: "terminal"` (SIDE-174) opens it beside the agent from `O`, PR rows and `cmd+shift+r`; `"zoomBrowser": true` maximizes these splits; `cmd+shift+option+r` opens the PR the other way.
- **Worktree previews:** open the issue's portless preview URL beside the agent; `ctrl+g` sends a broken element straight to it.
- **Agent self-check:** with `action`, the agent can snapshot its own preview and click through the change before opening the PR.

## Open questions

- Rex renders kitty graphics, but scroll and input feel in a narrow split are untested.

## Next step

Install (`brew install terminal-browser`), sign in to Linear, and try `terminal-browser open <review URL>` in a split beside an agent. If it holds up, file the alto-watches trigger and the `prTarget` option as issues.
