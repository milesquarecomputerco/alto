# Issue sessions

What a Claude Code session launched from a Linear issue should give you beyond the agent: one-key access to the issue, PR, worktree and lazygit, plus a preview URL per worktree. Explored in SIDE-35.

## Shortcuts: Rex key bindings (built)

`rex/alto.lua` binds six keys that act on the focused agent pane. alto labels each agent pane with its issue ID and records its worktree and issue URL in `state.json`, so the Lua action can find everything from the pane alone.

| Key | Action |
|---|---|
| `cmd+shift+i` | Open the issue in Linear |
| `cmd+shift+r` | Open the branch's PR, or the branch on GitHub if there's no PR yet |
| `cmd+shift+e` | Open the worktree with `editor` from the config (Finder if unset) |
| `cmd+shift+g` | lazygit in a split to the right of the agent; `q` closes it |
| `cmd+shift+option+g` | lazygit in a floating layer over the tab; `q` closes it |
| `cmd+shift+m` | Merge the branch's PR in a popup, after a y/N. Squash if the repo allows it, else merge, else rebase. Deletes the remote branch |

They're also in Rex's command palette under **Alto**. In any other pane they log a warning and do nothing.

Why Rex bindings and not the alternatives:

- **A companion TUI pane** (a split beside each agent) costs screen space on every tab for actions you take a few times per issue. Rejected.
- **Claude Code's status line** can't take keys. It can show clickable OSC 8 links, but Claude Code's support for them has broken before ([#21586](https://github.com/anthropics/claude-code/issues/21586), [#35040](https://github.com/anthropics/claude-code/issues/35040), both since closed). Good for display, not for actions. See below.
- **Rex floating layers** (`session.new_layer`) are the equivalent of tmux's `display-popup`, for when lazygit should overlay the agent instead of taking a split (`cmd+shift+option+g`).

Gotchas found while building it:

- Rex Lua has no `os.execute` or `io.popen`. Use `rex.exec{argv}`, which waits and returns `{ok, code, stdout, stderr}`. Background slow commands with `sh -c '… &'`.
- The Rex server and the shells it starts don't have Homebrew's PATH (set in `.zshrc`, not `.zprofile`). The actions prepend it, and resolve lazygit's full path.
- An action's `ctx` has `session_id` and `block_id` but no window. `session.new_layer` without `window_id` creates nothing, so the action looks up the pane's window from `session.view`.
- Launches from before this change have no `url`. The issue action borrows the Linear workspace from any launch that has one, so it works after the first new launch.

## Status line

`bin/alto-statusline` prints `SIDE-35 · ⌘⇧ i issue · r PR · e editor · g lazygit · m merge` for an alto agent, nothing otherwise. `~/.claude/statusline-command.sh` (global) adds it as a dim third line.

- It matches the launch whose `blockId` is `$REX_BLOCK`. Rex sets that in every pane and Claude Code passes its env to the status line command, so the hint shows exactly where the Rex keys work. Falls back to the launch's `claudeSession` matching the status line's `session_id`.
- Plain `sh` + `jq`: the status line reruns often, and starting `tsx` each time is too slow.
- Not built: PR state and preview URL. They'd need a cached `gh` call to stay fast.

A zero-code piece: Claude Code's `footerLinksRegexes` setting turns issue IDs in the conversation into clickable footer badges.

```json
"footerLinksRegexes": [
  { "type": "regex", "pattern": "\\b(?<key>(NYC|HAR|SIDE)-\\d+)\\b", "url": "https://linear.app/mile-square-computing-co/issue/{key}", "label": "{key}" }
]
```

## Preview servers: portless (not built)

[portless](https://github.com/vercel-labs/portless) (Vercel Labs, v0.16, active) replaces ports with stable named URLs. `portless run next dev` serves `https://<project>.localhost` and picks a free port from 4000–4999 via `PORT`. In a linked worktree it adds the last `/` segment of the branch as a subdomain, so main and a worktree run side by side.

alto's branches are `awaxman11/side-35-explore-tui-for-linear-issue-sessions`, which makes a long subdomain. Setting `PORTLESS_PREFIX` to the issue ID in the agent's environment at launch gives `side-35.alto.localhost`.

What it would take:

1. Per Next.js repo (therapist-site, claude-digest, adam-portfolio, sleep-training via turbo): `"dev": "portless run next dev"`, or a `portless.json` with the name.
2. alto's launch: export `PORTLESS_PREFIX=<issue-id>` before `claude …`.
3. Show the URL: `portless list` / `portless get` (or its MCP server) gives the route for a worktree. alto could add it to the Issues row and the Today view, and a fifth Rex key could open it.
4. First run installs a local CA and may ask for `sudo` (`--unprivileged` skips it).

## Repo changes for worktrees (not built)

- **Env files:** alto's worktrees are made with `git worktree add`, so they don't get `.env.local`. Claude Code's `.worktreeinclude` only applies to worktrees Claude itself creates. alto should copy the files a repo's `.worktreeinclude` lists in `ensureWorktree`, so one file serves both paths.
- **Dependencies:** a fresh worktree has no `node_modules`. Agents currently symlink the main checkout's. Fine until a branch changes dependencies.
- **Ports:** portless removes the port collisions between worktrees.
