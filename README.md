# alto

A command center for [Rex](https://www.superlogical.com/updates/public-testing-beginning), with Linear as the source of truth. It lists your Linear issues, launches Claude Code on one in its own git worktree and Rex tab, and shows what every agent is doing.

<!-- GIF (≤10s): scenes 1 and 5 of docs/demo-video.md, launch an issue, then merge and the tab closes -->

```
 1 Issues   2 Sessions                                    2 working  1 need input  alto
 8 issues · enter launch/focus · S split · o open in Linear · / filter

   ◐ In Progress 2
 › ENG-9   Automate duplicate account cleanup        4/7 · 4 PRs · Improvement   ● working
   WEB-1   Add pricing page to marketing site        1 PR · Feature              ◆ needs input

   ○ Todo 6
   APP-5   Turn on early-access form                 Feature
```

## Requirements

> [!IMPORTANT]
> alto runs on **macOS** inside **Rex**, which is invite-only while in public testing. Join its [mailing list](https://www.superlogical.com/updates/public-testing-beginning) for an invite before installing.

- Rex, with **Rex → Settings → Rex Server → Remote Control** on
- [Claude Code](https://claude.com/claude-code), signed in. other agents are experimental
- git and Node 20.12+
- A Linear account: a personal API key, or a browser sign-in where API keys aren't allowed
- Optional: [`gh`](https://cli.github.com), signed in. Without it, PR status, Today's PR rows and merging are off

## Quickstart

```sh
git clone https://github.com/milesquarecomputerco/alto.git && cd alto
npm install
ln -s "$PWD/bin/alto" ~/.local/bin/alto   # any folder on your PATH
alto init
alto                                       # inside a Rex tab
```

`alto init` checks the requirements (it stops on a missing one and offers its fix command; `s` skips `gh` for now), connects Linear (API key or browser sign-in), recommends teams and projects from your assigned issues (`tab` browses all, `/` searches), and finds each one's repo: the clone its PRs came from (under `~/Projects`, `~/code`, `~/src`, `~/dev`, `~/Developer`, `~/Documents/GitHub`, `~/GitHub`, `~/repos`, `~/workspace`, the folder you run it from, or anywhere Spotlight finds it), else a folder or repo title (first heading of its README.md, CLAUDE.md or AGENTS.md) named like the project. A repo it can't find takes a typed path (`tab` completes) or `c` to clone it into `~/Projects`. Then you choose the agent (Claude Code; the others are marked experimental) and whether to install the Rex shortcuts, it saves the config, and on a first run ends by launching an agent on one of your issues. Rerun it to add or remove projects; other settings are kept. To add one without leaving alto, press `a` in Settings (or pick **Add a project** in `g`): pick a team or project, confirm its repo (found the same way, `c` clones) and Rex session, `enter` saves. It also opens on first launch when there's no config.

Running `alto` a second time jumps to the one that's already open. `alto doctor` reruns the checks plus a Linear connection check, prints the fix command for anything missing, and exits 1 when a required one fails.

> [!TIP]
> Turn on Linear's GitHub integration (Linear → Settings → Integrations → GitHub) with its PR status automations. Agents put the issue ID in the branch and PR title, so opening a PR moves the issue to In Review and merging moves it to Done. alto then closes the finished agent and cleans up its worktree on its own.

<details>
<summary>Manual setup (what <code>alto init</code> does)</summary>

```sh
# Connect Linear, one of:
# a) Personal API key (Linear → Settings → Security & access → Personal API keys)
mkdir -p ~/.config/alto && echo 'LINEAR_API_KEY=lin_api_…' > ~/.config/alto/.env && chmod 600 ~/.config/alto/.env
# b) No API keys allowed (e.g. a work workspace): sign in through Linear's MCP server
alto login

# ctrl+0 → back to alto (more with "homeKeys", see Customizing), from anywhere in Rex
# cmd+t in a project's session → new tab in the project's repo
ln -s "$PWD/rex/alto.lua" ~/.config/rex/alto.lua
echo 'require("alto")' >> ~/.config/rex/init.lua
rex config reload
```

Then add projects to `~/.config/alto/config.json` (see [Customizing](#customizing)).

While alto runs it reloads Rex's config when `rex/alto.lua` changes (and once at startup), so pulled changes to the Rex keys take effect without a manual `rex config reload`.

</details>

## Keys

| Key | Issues | Sessions |
|---|---|---|
| `enter` | Launch Claude in a new tab in the project's session, or focus its agent | Jump to session, tab or pane |
| `S` | Launch in a split in the first tab of the project's session, or focus its agent | |
| `b` | Launch in a new tab in the background, staying on alto | |
| `x` | Mark an issue; with any marked, `enter` / `S` / `b` launch them all (`esc` clears) | Close tab or pane, or remove a stale worktree (asks first) |
| `space` / `e` | Show or hide sub-issues | |
| `F` | Sub-issues only: list your open sub-issues in place of their parents | |
| `i` | Issue details: description, sub-issues and comments, without leaving alto (`j`/`k` scroll, `enter` launch, `o` open in Linear, `esc` close) | Same, for the pane's issue |
| `o` | Open in Linear | |
| `O` | Open the issue's PR (newest), on GitHub or Linear per Settings | |
| `P` | Move the issue to any active project (or none). Its team's projects are listed first | |
| `s` | Change the issue's status (any of its team's, Backlog to Canceled) | Group by agent status → Linear status → session |
| `M` | Merge the issue's PR (newest), after a y/n; refuses one with merge conflicts | |
| `C` | Fix merge conflicts: tell the issue's agent to merge `main` in, resolve conflicts and push (launches or resumes one if none is open). **Auto-fix conflicts** in Settings does this on its own | |
| `z` | Pause: close its agent and move it to Paused (again to unpause) | Pause the pane's issue; on a paused issue, unpause |
| `X` | Close and clean up: close the issue's agent and every pane in its worktree, then remove the worktree (asks first) | Same, for the pane's issue |
| `W` | | Clean up worktrees: check now, then remove every stale or finished worktree after one y/n that names them and what's lost (only the filtered session's, when filtered) |
| `Z` | Show or hide the Paused section | Show or hide the Paused section |
| `/` | Filter | |
| `n` | Quick capture: write a note in a panel (type `@` to pick the project; it starts at the project filter, and backspace at the start of the note clears it), Claude files it as a Linear issue in the background. Files dragged into the note are uploaded and embedded in the issue. `tab` also starts work on it, like `b`. If filing fails, the next `n` reopens the note to retry | |
| `f` | Feedback about alto: like `n`, but sent to alto's maintainer, with alto's commit, the tab, terminal size and agent in a collapsed Context section. With `"feedback"` in config, filed in that team/project instead | |
| `g` | Go-to palette: sessions, tabs, issues | |
| `p` `1-9` | Jump to the Nth Rex session | |
| `←` `→` / `h` `l` | Filter by project (Stats: range) | Filter by session |
| `[` `]` | | (Log) previous / next day, week or month |
| `D` | | (Log, Day) Sign off: rewrite the day as an editorial overview |
| `c` | | Show only panes running Claude Code |
| `1`-`7` / `tab` | Switch view: Issues, Backlog, Sessions, Today, Log, Stats, Settings | |
| `r` / `q` | Refresh / quit | |
| `?` | List every key, including the Rex ones (`/` searches them, `esc` closes) | |
| `ctrl+0` | (in Rex) back to alto; add keys with `"homeKeys"` | |
| `cmd+t` | (in Rex) new tab in the session's project repo; a normal new tab in other sessions | |
| `cmd+shift+i` / `r` / `e` / `l` | (in an agent pane) open its issue, its PR, its worktree in your editor, or lazygit in a split beside it | |
| `cmd+shift+m` | (in an agent pane) merge its PR, after showing it and asking y/N | |
| `cmd+shift+x` | (in an agent pane) close and clean up, like `X`, after a y/N | |
| `cmd+shift+option+l` | (in an agent pane) lazygit in a popup | |
| `cmd+shift+option+r` | (in an agent pane) its PR in a terminal-browser split, the other way from **Browser splits**: maximized by default, beside the agent when that's set to Maximized | |
| `cmd+shift+b` | (in an agent pane) its worktree's running preview in [terminal-browser](docs/terminal-browser.md), split beside it; `ctrl+g` there sends a picked element to the agent | |

The only Rex default these replace is `cmd+t` (New Tab), which still opens a normal tab outside project sessions.

## Launching

Issues and Backlog list your assigned issues in configured projects (`a` in Settings adds one), plus any issue with an agent running.

`enter` on an issue:

1. Fetches the default branch and the issue's branch (not every branch: large repos track thousands), moves the issue to In Progress, and adds `.claude/worktrees/` to the repo's `.git/info/exclude`.
2. Opens a tab in the project's Rex session right away. The checkout of `<repo>/.claude/worktrees/<id>` on the issue's branch runs in that tab, so a big repo's checkout shows progress instead of delaying the tab (skipped for projects with `worktrees: false`, and for a worktree that already exists).
3. Runs `claude` in the worktree with the launch prompt: the issue's title, URL, description and comments, plus the default steps (commit with the ID, push, open a PR titled with it). The agent doesn't need Linear access. If the checkout fails, Claude doesn't start. When it just created the worktree and the project has a `setup` command (e.g. `"setup": "./bootstrap-worktree.sh"`), that runs first; Claude starts even if it fails, so the error stays on screen.

A project's `teardown` command (e.g. `"teardown": "linctl dev stop"`) runs in a worktree when alto auto-closes its finished agent and again before it removes the worktree, so dev servers don't outlive the work. It only runs inside `.claude/worktrees/`, never in the main checkout.

For repos that run dev stacks with `linctl dev` (linear-app), set `"linctl": true` on the project. Sessions then shows each pane's local app port (`● :19200`, green once every service answers), and `o` on a pane opens it; without one, `o` opens the pane's issue.

The pane is labeled with the issue ID, and its status column follows Claude's own status reports.

## Paused issues

`z` parks an issue you aren't working on right now. alto closes its agent's pane (asking first if the agent is working or waiting on you) and moves the issue to a collapsed **Paused** section at the bottom of Issues, Backlog and Sessions. `Z` shows the section. `enter` on a paused issue unpauses it and resumes its Claude conversation; `z` just unpauses it. The worktree stays as it was.

Pauses are kept in alto's `state.json`, not in Linear, so the issue's status doesn't change. A paused issue that goes Done or Canceled is dropped from Paused.

## Finished issues

When an issue goes Done or Canceled in Linear (say, its PR merged), alto closes its agent's pane within about 10 seconds (30 with `alto login` instead of an API key), wherever you merged: Linear, GitHub or `cmd+shift+m`. If the agent was the tab's only pane, the whole tab closes. Agents still working or waiting on you are left open until they settle. Turn this off with `"autoCloseDone": false` in the config.

`enter` on a finished issue (e.g. under Today → Done since yesterday) resumes its Claude conversation in a new tab, without moving the issue back to In Progress. alto pins each launch's Claude session ID (`--session-id`) so it knows which conversation to resume.

Every 5 minutes alto also removes worktrees of finished issues, along with their local branches. A worktree is kept while a pane is open in it, while it has uncommitted files (untracked files identical to ones in the main checkout, like the `AGENTS.md` that `next dev` writes, don't count), or while its commits aren't merged (by a merged PR or on `main`). Kept worktrees are reported once in the status line. Resuming an issue whose worktree was removed rebuilds it at the same path from `main`. Turn this off with `"cleanWorktrees": false`.

This covers every worktree under `.claude/worktrees/` in a project's repo, including ones alto didn't make (`claude -w`, agents, by hand). The issue comes from alto's launch record, else the folder or branch name (`eng-12`, `user/eng-12-…`). One with no issue is removed once its PR merges, or once it has no commits ahead of `main` and has sat idle for `staleWorktreeDays` (default 7). Unmerged or uncommitted work is never removed on its own: it's listed under **Stale worktrees** at the bottom of Sessions, where `x` removes it (the branch is kept if it has unmerged commits). `W` removes them all at once: it checks every worktree right away (including ones cleanup would remove on its next run, and even with `"cleanWorktrees": false`), lists them in a single y/n, and removes nothing until you answer.

To close one by hand, press `X` on the issue (or its pane in Sessions). alto closes its agent and any other pane open in the worktree (a dev server, lazygit; a tab whose panes all close goes too), runs the project's `teardown`, and removes the worktree. The y/n names what's lost: uncommitted files are deleted, and a branch with unmerged commits is kept. `enter` later resumes the conversation in a rebuilt worktree.

## Today

Tab 4 is a morning brief:

- **Needs you:** agents waiting on you or errored, and PRs with merge conflicts, failing checks or changes requested
- **Ready to merge:** open PRs with checks green
- **In progress** and **Up next** (top 3 Todo)
- **Done since yesterday:** completed issues and merged PRs

PRs come from `gh` (must be logged in), limited to the GitHub remotes of the repos in your config. `enter` launches/focuses an issue or opens a PR; `o` opens either.

The Brief view (`←` `→`) is Claude's written take on the same data, cached for the day (`R` rewrites it). It stays high-level: launch-blocking work, projects stalled 7+ days, and one line per project. A project's `"briefCommands"` add numbers of your own: each shell command runs in the project's repo when the brief is written, and its output goes into that project's facts as written (e.g. `["./scripts/traffic-summary.sh"]` printing `- Signups: 42 this week, up from 30`). A command that fails is reported in the facts instead.

## Log

Tab 5 is a look-back: what got done each day, rolled up by week and month. `←` `→` switch between Day, Week and Month; `[` `]` step back and forward; `R` rewrites.

- **Facts** come from git (your commits on any branch of each configured repo), GitHub (PRs opened and merged), Linear (issues created, completed, canceled) and Claude Code (interactive sessions in `~/.claude/history.jsonl`, by first prompt). They're saved per day in `~/.local/state/alto/logs/days/`, so any log can be rewritten without re-fetching.
- **Logs** are written by `claude -p` (`logModel`, default sonnet) to `~/.local/state/alto/logs/` as `2026-11-07.md`, `2026-W45.md` and `2026-11.md`. Rollups read the days' facts directly, not the daily logs. A period with no activity gets a stub, no model call.
- **Catch-up:** on the first Linear poll of each day, alto writes yesterday's log and last week's and last month's rollups if they're missing. The Today brief waits for yesterday's log and reads it. Turn this off with `"autoLog": false`.
- A log written before its period ended shows "new activity" once the facts change; `R` brings it up to date.
- **Sign-off:** `D` on a Day rewrites it as an editorial overview: the day's main story, what shipped, what's still open, and its pace against the 7 days before (issues closed, tokens spent, PRs, commits, agent time, sessions; tokens and time come from the same transcripts as Stats). The header then says "signed off", and `R` keeps the editorial style.

From a shell: `alto log [day|week|month] [YYYY-MM-DD] [--facts] [--rewrite] [--signoff]` prints a log (or its raw facts).

## Stats

Tab 6 is a dashboard of issues done, PRs merged, tokens and agent time:

- **Totals** for the range up top; the highlighted one is what the chart and table show (`m` cycles it).
- **Daily chart**, stacked by project (`c` hides it). Six projects get a color; the rest fold into Other. Today has no chart, since it's one day.
- **Table** by issue or by project (`s`), biggest first. `enter` launches or focuses an issue's agent, `o` opens it in Linear.
- `←` `→` switch Today, 7 days (default) and 30 days. The footer shows all four numbers for the selected row and splits its tokens into input, cache write, cache read and output. Most of the total is usually cache reads.

Where the numbers come from:

- **Tokens and agent time:** Claude Code's transcripts (`~/.claude/projects`). The folder maps to a project, and the branch (or worktree folder) maps to an issue. Agent time adds up the gaps between transcript events, leaving out pauses over 5 minutes. Parallel sessions add up, so a day can show more agent time than wall time.
- **Issues and PRs:** Linear and GitHub, as in Today.
- Per-transcript totals are cached in `~/.local/state/alto/usage-cache.json`, so only live sessions get re-read. They stay there after Claude prunes old transcripts.

## Settings

Tab 7 changes a few options in place; each change is saved to `config.json` right away. `j`/`k` picks a setting, `←` `→` or `enter` changes it. Your projects are listed below; `a` adds one.

- **Default agent:** Claude Code (`claude`). Codex (`codex`), Pi (`pi`) and OpenCode (`opencode --prompt`) are experimental: no pane status, resume, `C`/auto-fix conflicts or Stats. Sets `agentCommand`; any other command shows as Custom.
- **Open PRs in:** GitHub, Linear's review page (`"prTarget": "linear"`), or Linear's review page in a [terminal-browser](https://github.com/zenbu-labs/terminal-browser) split beside the issue's agent (`"prTarget": "terminal"`; beside alto when there's no agent). Applies to `O` and PR rows in Today. A PR Linear hasn't synced opens on GitHub. `cmd+shift+r` in Rex opens GitHub, or with `terminal`, the split.
- **Auto-open review:** off by default (`"autoOpenReview": true`). When an agent's issue gets a PR and Linear has synced it, alto opens Linear's review page in a terminal-browser split beside the agent, without taking focus. Once per PR, recorded in `state.json`; PRs already up when you turn it on are skipped.
- **Auto-fix conflicts:** off by default (`"autoFixConflicts": true`). On each Linear poll (every minute) alto checks your open PRs; when one has merge conflicts, it sends the issue's agent the same prompt as `C`, without taking focus. No agent open: it starts one in a background tab. Once per conflict, recorded in `state.json` and cleared when GitHub reads the PR as mergeable again. Skips paused and finished issues, panes not running Claude, and agents waiting on you (retried on the next poll).
- **Browser splits:** Beside agent, or Maximized over the tab (`"zoomBrowser": true`; Rex's zoom toggles it back). Applies to the PR with Terminal browser, to `cmd+shift+b`'s preview, and to auto-opened reviews.
- **Demo mode:** off by default (`"demoMode": true`). Issues, Backlog, Sessions, Today, `g` and the `@` picker in quick capture show only projects marked `"demo": true` in `projects`, for recording a walkthrough; with it off they hide those projects. Today shows the list without the brief. Stats, Log and background work (autoclose, cleanup, auto-open review, auto-fix conflicts) still cover every project. See [Demo videos](docs/demo-video.md).

## Linear sign-in

With `LINEAR_API_KEY` set, alto uses Linear's GraphQL API. Without it, it goes through Linear's MCP server (`mcp.linear.app`): `alto login` opens a browser sign-in, and the tokens are kept in the macOS Keychain (`alto-linear-mcp`). `alto logout` removes them. The MCP path is about 2x slower and loses a few things the MCP doesn't expose:

- Linear's manual order within a priority (issues sort by last update instead)
- Status colors (alto's defaults are used)
- PR links on issues come from `gh` instead: your open PRs, and ones merged in the last 90 days, matched by the issue ID in the branch or title
- Sub-issue progress counts only sub-issues assigned to you that are open or closed in the last 30 days

## Customizing

Three layers, each optional:

1. **Defaults** live in code. A fresh install works with just a `projects` list.
2. **`config.json`** (`~/.config/alto/config.json`) holds the keys you change. The Settings tab and `alto init` write it for you; edit it by hand for the rest.
3. **Prompt files** in `~/.config/alto/prompts/` replace the built-in prompts one at a time.

### config.json

The first run writes `~/.config/alto/config.json` with an empty `projects` list, which maps Linear team/project → repo → Rex session label. Other settings stay defaults in code, so only the keys you change are written. State is kept in `~/.local/state/alto/`.

alto checks the file against [`config.schema.json`](config.schema.json) on launch and exits with each bad field named (`projects[0].team: must be string`, `autoCloseDon: unknown key`). It also writes a `"$schema"` key pointing at that file, so editors autocomplete and flag typos as you type. After changing the `Config` type, run `npm run schema`.

```json
{
  "projects": [
    { "team": "ENG", "repo": "~/code/api", "session": "API" },
    { "team": "WEB", "project": "Marketing Site", "repo": "~/code/site", "session": "Site", "briefCommands": ["./scripts/traffic.sh"] }
  ],
  "guidelines": ["~/notes/linear-style.md"]
}
```

Agents and quick capture follow a Linear workflow in two parts. The linking rules ([`prompts/workflow.md`](prompts/workflow.md)) are always on: work on the issue's branch, put its ID in commits and the PR title, no `Fixes` line. The style rules come from `"linearStyle"`, chosen in `alto init`: `"alto"` (default, [`prompts/workflow-style.md`](prompts/workflow-style.md): read the issue first, tick its checklist, before and after screenshots for visible changes, comment when done, how capture titles, labels and files issues), `"none"`, or `{ "file": "~/notes/linear.md" }` to inline your own instead. Override either prompt like any other. `"guidelines"` adds more files on top for capture (title style, team table…).

Status groups (Issues, and Sessions grouped by agent or Linear status) show an icon before each title. Set `"groupIcons": false` for a more minimal view.

`"captureAutoStart": true` makes quick capture start work on new issues by default (`tab` still flips it per note). Sub-issues it files aren't started; their parent's agent covers them.

`"subIssuesOnly": true` starts Issues and Backlog with sub-issues only (`F` flips it). Each parent is swapped for its open sub-issues assigned to you, flat under their own status; a parent with none, or a paused one, stays as it is.

`f` sends feedback about alto to its maintainer. Your own `claude -p` drafts the issue from your note; the note, any dragged-in images (PNG, JPEG, GIF, WebP, up to 4) and the context line shown in the modal go to a small hosted endpoint that files it in the maintainer's Linear. `"feedbackUrl"` points `f` at another endpoint, or `false` turns it off. `"feedback": { "team": "SIDE", "project": "Alto" }` instead files it with your own Linear, in that team and project whatever the note says.

`"editor": "cursor"` sets what `cmd+shift+e` opens a worktree with (Finder if unset).

`"homeKeys"` adds Rex keys that jump back to alto, on top of `ctrl+0`. None are bound by default because they can replace Rex's own shortcuts or need a key not everyone has. Run `rex config reload` after changing it. For example:

- `"cmd+p"`: replaces any app shortcut on cmd+p
- `"cmd+enter"`: replaces Rex's Split Best Fit shortcut
- `"cmd+ctrl+alt+shift+1"`: hyper+1, if you have a Hyper key (e.g. Raycast's caps lock)

Other keys and their defaults (all in [`src/config.ts`](src/config.ts)):

| Key | Default | |
|---|---|---|
| `agentCommand` | `"claude {prompt}"` | Command run in new agent tabs (Settings → Default agent) |
| `prTarget` | `"github"` | Where PRs open: `github`, `linear` or `terminal` |
| `autoCloseDone` | `true` | Close a finished issue's agent |
| `cleanWorktrees` | `true` | Remove finished issues' worktrees |
| `staleWorktreeDays` | `7` | Idle days before a worktree with no issue is removed or listed as stale |
| `autoLog` | `true` | Write missing logs in the background |
| `autoOpenReview` | `false` | Open a PR's Linear review beside its agent (Settings) |
| `zoomBrowser` | `false` | Browser splits maximized instead of beside the agent (Settings) |
| `demoMode` | `false` | Show only projects marked `"demo": true`; off hides them (Settings) |
| `captureModel` / `briefModel` / `logModel` | `haiku` / `sonnet` / `sonnet` | Models for quick capture, the Today brief and logs |

Per project: `project` (omit to match the whole team), `worktrees`, `setup`, `teardown`, `linctl`, `briefCommands` and `demo` (see [Launching](#launching) and [Today](#today)).

### Prompts

Every prompt alto sends to Claude is a file in [`prompts/`](prompts): `launch` (`launch-checkout` for `worktrees: false`), `brief`, `capture`, `feedback`, `workflow`, `workflow-style`, and `log-day`, `log-rollup`, `log-signoff`, plus the `log-rules` they share. To change one, copy it to `~/.config/alto/prompts/` with the same name and edit it. Your copy replaces the built-in and is read on each use, so no restart is needed.

`{{name}}` placeholders are filled in when the prompt is sent: `{{id}}`, `{{title}}`, `{{url}}`, `{{branch}}`, `{{worktree}}`, `{{description}}`, `{{comments}}` and `{{workflow}}` in the launch prompts (alto fetches the description and comments only if the prompt uses them), `{{workflow}}` and `{{guidelines}}` in capture, `{{facts}}` in the brief and logs, and so on. Each file shows the ones it gets. An unknown placeholder is left as written.

### Status line

Optional: show the issue ID, its Linear status and these keys in an agent's Claude Code status line (`SIDE-35 · In Progress · ⌘⇧ i issue · r PR · e editor · g lazygit · b preview · m merge · x close`). Link the helper, then call it from your status line script with the session ID from its stdin:

```sh
ln -s "$PWD/bin/alto-statusline" ~/.local/bin/alto-statusline
# in ~/.claude/statusline-command.sh:
hint=$(alto-statusline "$(echo "$input" | jq -r .session_id)")   # empty outside alto agents
```

## What alto reads and sends

alto runs on your Mac. Besides Linear, GitHub (`gh`) and Rex, it reads:

- **Claude Code transcripts** (`~/.claude/projects/**/*.jsonl`) for Stats and the sign-off's pace: token counts, timestamps, folder and branch. Totals are cached in `~/.local/state/alto/usage-cache.json`
- **`~/.claude/history.jsonl`** for the Log: each interactive session's first prompt (up to 160 characters), prompt count and time
- **git** in each configured repo: your commits, for the Log
- **`briefCommands`** output, for the Today brief

It sends text to Claude only through `claude -p` on your machine, under your own Claude Code account:

| Prompt | Sends | Model |
|---|---|---|
| Today brief | Your issues and PRs per project, `briefCommands` output and yesterday's log | `briefModel` |
| Logs and sign-off | The day's facts: commits, PRs, Linear issues, sessions' first prompts; the sign-off adds token and agent-time totals | `logModel` |
| Quick capture | Your note, matching Linear issues, your project list, the workflow and `guidelines` files. No tools or MCP servers | `captureModel` |

Agents get the launch prompt (the issue's title, URL, description and comments) like any Claude Code session. Every prompt is a file in [`prompts/`](prompts), so you can read exactly what's sent.

## From your phone

Rex's server can join your tailnet as its own device (`rex`), so the Mac doesn't need the Tailscale app.

1. `rex server tailscale on`, then open the sign-in link it prints (also in `rex server status`)
2. In the [Tailscale admin](https://login.tailscale.com/admin/dns), turn on MagicDNS and HTTPS Certificates. If you turned them on after step 1, run `rex server tailscale off && rex server tailscale on`
3. On the phone, sign in to the Tailscale app with the same account, then in Rex tap **Pair via QR Code** and scan `rex server tailscale pair`

It stays on until the Rex server restarts. Run `rex server tailscale on` again after that; the node keeps its sign-in. Below 72 columns alto switches to a compact layout: a one-line header, and Issues and Sessions rows show just the ID or pane name, title and agent icon. The footer under the list has the rest.

## Recording videos

`scripts/record` records the screen and the keys you press. `scripts/autozoom` then zooms into each action, like Screen Studio, and shows the keys as badges. Both need ffmpeg; `record` also needs Xcode's command line tools (for `swiftc`) and your terminal allowed under Screen Recording and Input Monitoring.

```sh
scripts/record demo             # ctrl+c to stop → demo.mov, demo.keys.jsonl
scripts/autozoom demo.mov --check   # one frame per action: changed area in cyan, zoom in red
scripts/autozoom demo.mov           # → demo.zoomed.mp4
```

With the key log, only changes that follow a keypress count, so an agent finishing or a notification doesn't move the camera. A change that fills the screen (a new view, switching tabs) shows the whole window; a local one (moving through a list) zooms in, and the camera stays put while the next actions land in view. The key log holds everything typed while recording, passwords included.

Without a key log, `autozoom` works on any recording by guessing actions from what changes.

- `--no-badges`: zoom without showing keys
- `--area x,y,w,h`: only look for actions here, in video pixels, and frame it
- `--ignore x,y,w,h`: skip changes here (repeatable)
- `--zoom` (max scale, default 2.2), `--hold` (seconds before zooming back out, default 2.5), `-o` (output path)

## Docs

- [Rex features](docs/rex-features.md): what Rex can automate and what alto uses
- [Decisions](docs/decisions.md): what was built and why
- [Issue sessions](docs/issue-sessions.md): shortcuts from an agent pane, plus worktree previews (portless) and env files
- [Open-sourcing](docs/open-source.md): what it would take to publish alto
- [terminal-browser](docs/terminal-browser.md): what a browser in a Rex pane could do for alto
- [Clean-room onboarding test](docs/clean-room.md): run first-run setup as a new user (`scripts/clean-room`)
- [Onboarding, step by step](docs/onboarding.md): screenshots of each `alto init` step
- [Demo videos](docs/demo-video.md): walkthrough and short-cut scripts, and a repeatable demo (`npm run demo`)

## Contributing

alto is a personal tool, shared as is. Forks, personal adaptations and experiments are welcome; you don't need to send anything back. The supported stack is macOS, Rex, Claude Code, Linear, git and `gh`. Other agents and integrations are experimental, with no promise to keep each one working. Issues are welcome; discuss a PR in an issue first. See [CONTRIBUTING.md](CONTRIBUTING.md).

alto has no telemetry.

## License

[MIT](LICENSE)
