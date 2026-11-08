# alto

A command center for Rex, with Linear as the source of truth. It lists your issues, launches Claude Code on one in its own Rex tab or split, and shows what every agent is doing.

```
 1 Issues   2 Sessions                                    2 working  1 need you  alto
 8 issues · enter launch/focus · S split · o open in Linear · / filter

   ◐ In Progress 2
 › NYC-9   Automate artist and event dedup           4/7 · 4 PRs · Improvement   ● working
   SIDE-1  Add private skills guide to personal site 1 PR · Feature              ◆ needs you

   ○ Todo 6
   HAR-5   Turn on early-access form                 Feature
```

## Setup

```sh
npm install
ln -s "$PWD/bin/alto" ~/.local/bin/alto

# Linear → Settings → Security & access → Personal API keys
mkdir -p ~/.config/alto && echo 'LINEAR_API_KEY=lin_api_…' > ~/.config/alto/.env && chmod 600 ~/.config/alto/.env

# cmd+p, cmd+enter, ctrl+0 or hyper+1 → back to alto, from anywhere in Rex
ln -s "$PWD/rex/alto.lua" ~/.config/rex/alto.lua
echo 'require("alto")' >> ~/.config/rex/init.lua
rex config reload
```

Turn on **Rex → Settings → Rex Server → Remote Control**. Without it, alto can't switch the app between sessions.

Run `alto` inside a Rex tab. Running it a second time jumps to the one that's already open.

## Keys

| Key | Issues | Sessions |
|---|---|---|
| `enter` | Launch Claude in a new tab in the project's session, or focus its agent | Jump to session, tab or pane |
| `S` | Launch in a split in the first tab of the project's session, or focus its agent | |
| `space` / `e` | Show or hide sub-issues | |
| `o` | Open in Linear | |
| `O` | Open the issue's PR (newest) | |
| `/` | Filter | |
| `x` | | Close tab or pane (asks first) |
| `n` | Quick capture: type a note, Claude files it as a Linear issue in the background | |
| `g` | Go-to palette: sessions, tabs, issues | |
| `p` `1-9` | Jump to the Nth Rex session | |
| `←` `→` / `h` `l` | Filter by project | Filter by session |
| `s` | | Group by agent status → Linear status → session |
| `c` | | Show only panes running Claude Code |
| `1`-`4` / `tab` | Switch view: Issues, Backlog, Sessions, Today | |
| `r` / `q` | Refresh / quit | |
| `cmd+p` / `cmd+enter` / `ctrl+0` / `hyper+1` | (in Rex) back to alto | |

## Launching

`enter` on an issue:

1. Creates `<repo>/.claude/worktrees/<id>` on the issue's branch and adds `.claude/worktrees/` to the repo's `.git/info/exclude` (skipped for projects with `worktrees: false`).
2. Moves the issue to In Progress.
3. Opens a tab in the project's Rex session and runs `claude 'Work on <ID>…'`.

The pane is labeled with the issue ID, and its status column follows Claude's own status reports.

## Finished issues

When an issue goes Done or Canceled in Linear (say, its PR merged), alto closes its agent's pane within a minute. If the agent was the tab's only pane, the whole tab closes. Agents still working or waiting on you are left open until they settle. Turn this off with `"autoCloseDone": false` in the config.

`enter` on a finished issue (e.g. under Today → Done since yesterday) resumes its Claude conversation in a new tab, without moving the issue back to In Progress. alto pins each launch's Claude session ID (`--session-id`) so it knows which conversation to resume.

## Today

Tab 4 is a morning brief:

- **Needs you:** agents waiting on you or errored, and PRs with failing checks or changes requested
- **Ready to merge:** open PRs with checks green
- **In progress** and **Up next** (top 3 Todo)
- **Done since yesterday:** completed issues and merged PRs

PRs come from `gh` (must be logged in), limited to the GitHub remotes of the repos in your config. `enter` launches/focuses an issue or opens a PR; `o` opens either.

The Brief view (`←` `→`) is Claude's written take on the same data, cached for the day (`R` rewrites it). It stays high-level: launch-blocking work, projects stalled 7+ days, and one line per project. A project with `"gscProperty": "sc-domain:example.com"` in the config adds live Google Search Console traffic, pulled with the [claude-seo](https://github.com/AgriciDaniel/claude-seo) plugin's `gsc_query.py` (the same setup `/seo-monthly-review` uses; auth lives in `~/.config/claude-seo/`).

## Config

The first run writes `~/.config/alto/config.json`, which maps Linear team/project → repo → Rex session label. State is kept in `~/.local/state/alto/`.

Status groups (Issues, and Sessions grouped by agent or Linear status) show an icon before each title. Set `"groupIcons": false` for a more minimal view.

## Docs

- [Rex features](docs/rex-features.md): what Rex can automate and what alto uses
- [Decisions](docs/decisions.md): what was built and why
