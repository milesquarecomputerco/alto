# alto

A command center for [Rex](https://www.superlogical.com/rex), with Linear as the source of truth. It lists your Linear issues, launches Claude Code on one in its own git worktree and Rex tab, and shows what every agent is doing.

https://github.com/user-attachments/assets/257264a9-bab6-4990-85a7-c847a5ed58d2

![alto's Issues view in Rex, with three agents working](assets/screenshot.png)

▶ [Watch the walkthrough](https://x.com/ajwaxman/status/2130143034730004938) (9 min)

## Requirements

alto runs on **macOS** inside Rex. Linux works too, experimentally: see [Linux](#linux).

- [Rex](https://www.superlogical.com/rex/download) (free), with **Rex → Settings → General → Remote Control** on
- [Claude Code](https://claude.com/claude-code), signed in. other agents are experimental
- git and Node 20.12+
- A Linear account ([free sign-up](https://linear.app/signup)): a personal API key, or a browser sign-in where API keys aren't allowed
- Optional: [`gh`](https://cli.github.com), signed in. Without it, PR status, Today's PR rows and merging are off

### Linux

Experimental, like the rest of the stack outside macOS. What differs:

- **Rex keys** use `ctrl+alt` where macOS uses `cmd+shift` or `cmd` (see [Keys](#keys)). Rex takes them in every pane, so programs there (Emacs, readline) don't get them, and a desktop that binds one first (GNOME's `ctrl+alt+t`, KDE's `ctrl+alt+l`) keeps it from Rex
- **Links open on the computer showing Rex** through `rex open`, which matters when Rex is attached to a remote server
- **`alto login`** keeps its tokens in `~/.config/alto/linear-mcp.json`. When the browser is on another computer, the sign-in's `localhost` redirect reaches alto through a Rex forward if a Rex host has the same label as that computer's Rex app (`rex hosts add <label> <endpoint>`); otherwise alto asks you to paste the page's URL
- **`alto init`** finds folders with `fd` (`fdfind` on Debian and Ubuntu) in place of Spotlight, up to 6 levels under your home folder
- **`cmd+shift+e`'s equivalent** opens nvim in a split beside the agent unless `editor` is set

## Quickstart

```sh
npm install -g @milesquarecomputerco/alto
alto init
alto         # inside a Rex tab
```

**Upgrading:** `npm i -g @milesquarecomputerco/alto@latest`, or `U` in alto, which installs it and reopens. alto checks npm once a day and says when a new version is out, in its footer, `alto --version` and `alto doctor` (`NO_UPDATE_NOTIFIER=1` turns that off).

`alto init` checks the requirements, connects Linear, picks your teams and projects, finds their repos, and launches an agent on one of your issues. Rerun it any time to add or remove projects.

<details>
<summary>More on <code>alto init</code></summary>

1. **Checks the requirements.** Stops on a missing one and offers its fix command; `s` skips `gh` for now. Claude Code installed somewhere else or behind a wrapper: `p` sets its path
2. **Connects Linear** with an API key or a browser sign-in. No Linear yet? It opens the sign-up, then signs in
3. **Picks teams and projects**, recommended from your assigned issues. A team row takes the whole team, issues without a project included. `tab` browses all, `/` searches, `n` creates a project. With nothing to recommend, it offers a project per repo or folder you've worked in lately, its folder already set
4. **Finds each project's repo**, trying in order:
   - the folder holding the clones its PRs came from, when they're 2+ repos (`~/code/acme` for `api` and `web`)
   - the clone its PRs came from, under `~/Projects`, `~/code`, `~/src`, `~/dev`, `~/Developer`, `~/Documents/GitHub`, `~/GitHub`, `~/repos`, `~/workspace`, the folder you run it from, or anywhere Spotlight finds it
   - a folder or repo title (first heading of its README.md, CLAUDE.md or AGENTS.md) named like the project. Folders you've run Claude in, or with a CLAUDE.md or AGENTS.md, rank first. A folder of 10+ repos is never matched by name
   - a path you type (`tab` completes), or `c` to clone it into `~/Projects`
5. **Picks the agent** (Claude Code; the others are marked experimental) and whether to install the Rex shortcuts
6. **Saves the config.** On a first run, it ends by launching an agent on one of your issues

- **Rerun it** to add or remove projects; other settings are kept
- **Add a project without leaving alto:** `a` in Settings, or **Add a project** in `g`. Pick a team or project, confirm its repo (found the same way, `c` clones) and Rex session, `enter` saves
- **Start a new project:** same place. Type a name that isn't in Linear and pick **Create**, or pick a Linear project with no folder yet. `enter` creates what's marked `+`:
  - the folder, beside most of your other projects' repos, with a README and a first commit
  - a private GitHub repo with the folder's name (`gh`), or a clone if you already have one. `space` on the GitHub row turns it off, for a plain folder
  - the Linear project, in the team you pick (the one most of your projects are in comes first)
  - then it opens the project's issues, or quick capture if you have none there
- It also opens on first launch when there's no config

</details>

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

The ones you'll use most. `?` in alto lists them all.

| Key | Issues | Sessions |
|---|---|---|
| `enter` | Launch Claude in a new tab in the project's session, or focus its agent | Jump to session, tab or pane |
| `S` | Launch in a split in the first tab of the project's session, or focus its agent | |
| `b` | Launch in a new tab in the background, staying on alto | |
| `A` | Pick the agent (Claude Code, Codex, …), then launch in a new tab | |
| `i` | Issue details without leaving alto | Same, for the pane's issue |
| `o` | Open in Linear | |
| `z` | Pause: close its agent and move it to Paused (again to unpause) | Pause the pane's issue; on a paused issue, unpause |
| `X` | Close and clean up: close the issue's agent and every pane in its worktree, then remove the worktree (asks first) | Same, for the pane's issue |
| `/` | Filter | |
| `n` | Quick capture: jot a note, Claude files it as a Linear issue | |
| `g` | Go-to palette: sessions, tabs, issues | |
| `0` | Open the [captain](#captain), or focus it | |
| `1`-`7` / `tab` | Switch view: Issues, Backlog, Sessions, Today, Log, Stats, Settings | |
| `?` | List every key, including the Rex ones (`/` searches them, `esc` closes) | |
| `ctrl+0` | (in Rex) back to alto; add keys with `"homeKeys"` | |

<details>
<summary>All other keys</summary>

- **`i`:** shows the description, sub-issues and comments. `j`/`k` scroll, `enter` launches, `o` opens in Linear, `esc` closes
- **`n`:** type `@` to pick the project (it starts at the project filter; backspace at the start of the note clears it). Files dragged into the note are uploaded and embedded in the issue. `tab` also starts work on it, like `b`. If filing fails, the next `n` reopens the note to retry

| Key | Issues | Sessions |
|---|---|---|
| `x` | Mark an issue; with any marked, `enter` / `S` / `b` launch them all (`esc` clears) | Close tab or pane, or remove a stale worktree (asks first) |
| `space` / `e` | Show or hide sub-issues | |
| `F` | Sub-issues only: list your open sub-issues in place of their parents | |
| `v` | (Issues) Mine or Cycle: your teams' current cycle, everyone's issues, unassigned first; ones in projects alto doesn't cover list last (`enter` picks a repo). There `enter` / `b` / marks assign the issue to you before launching (asks when it's someone else's). Teams without cycles never see it | |
| `v` | (Backlog) Scope: your backlog, unassigned issues, or all of it in your configured teams and projects | |
| `O` | Open the issue's PR (newest), on GitHub or Linear per Settings | |
| `P` | Move the issue to any active project (or none). Its team's projects are listed first | |
| `s` | Change the issue's status (any of its team's, Backlog to Canceled) | Group by agent status → Linear status → session |
| `M` | Merge the issue's PR (newest), after a y/n; refuses one with merge conflicts. With [local landing](#landing-locally): rebase its branch onto your local default branch and mark it Done | |
| `C` | Fix merge conflicts: tell the issue's agent to merge `main` in, resolve conflicts and push (launches or resumes one if none is open); with local landing, to rebase onto local `main` instead. **Auto-fix conflicts** in Settings does this on its own | |
| `W` | | Clean up worktrees: check now, then remove every stale or finished worktree after one y/n that names them and what's lost (only the filtered session's, when filtered) |
| `Z` | Show or hide the Paused section | Show or hide the Paused section |
| `f` | Feedback about alto: like `n`, but sent to alto's maintainer, with alto's commit, the tab, terminal size and agent in a collapsed Context section. With `"feedback"` in config, filed in that team/project instead | |
| `p` `1-9` | Jump to the Nth Rex session | |
| `←` `→` / `h` `l` | Filter by project (Stats: range) | Filter by session |
| `[` `]` | | (Log) previous / next day, week or month |
| `D` | | (Log, Day) Sign off: rewrite the day as an editorial overview |
| `c` | | Show only panes running Claude Code |
| `r` / `q` | Refresh / quit | |

</details>

<details>
<summary>Rex keys (in an agent pane, plus <code>cmd+t</code>)</summary>

| Key | Does |
|---|---|
| `cmd+t` | New tab in the session's project repo; a normal new tab in other sessions |
| `cmd+shift+i` / `r` / `e` / `l` | Open its issue, its PR, its worktree in your editor, or lazygit in a split beside it |
| `cmd+shift+m` | Merge its PR, after showing it and asking y/N; with local landing, land it like `M` |
| `cmd+shift+x` | Close and clean up, like `X`, after a y/N |
| `cmd+shift+option+l` | Lazygit in a popup |
| `cmd+shift+option+r` | Its PR in a terminal-browser split, the other way from **Browser splits**: maximized by default, beside the agent when that's set to Maximized |
| `cmd+shift+b` | Its worktree's running preview in [terminal-browser](docs/terminal-browser.md), split beside it; `ctrl+g` there sends a picked element to the agent |
| `cmd+shift+o` | In the captain's tab: go to the agent whose PR is open beside the chat |
| `cmd+shift+m` | In the captain's tab: merge the PR open beside the chat, after a y/N, then show the next ready one |

The only Rex default these replace is `cmd+t` (New Tab), which still opens a normal tab outside project sessions.

On Linux the same keys are `ctrl+alt` in place of `cmd+shift` and `cmd` (`ctrl+alt+m`, `ctrl+alt+t`, `ctrl+alt+shift+r`): Linux desktops keep Super for the window manager, and Rex's Linux app uses `ctrl+shift`.

</details>

## How it works

How the pieces fit, where prompts and automation live, and what to change to adapt or replace them: [Architecture](docs/architecture.md).

### Launching

`enter` checks out the issue in its own worktree, opens a Rex tab, and starts Claude with the issue as the prompt.

<details>
<summary>Details</summary>

Issues and Backlog list your assigned issues in configured projects (`a` in Settings adds one), plus any issue with an agent running. `v` in Backlog switches to unassigned issues or the whole backlog; `enter` or `b` on one that isn't yours assigns it to you first (asking if it's someone else's).

**`enter` on an issue:**

1. **Prepares the repo.** Fetches the default branch and the issue's branch only (large repos track thousands of branches), moves the issue to In Progress, and adds `.claude/worktrees/` to the repo's `.git/info/exclude`
2. **Opens a tab** in the project's Rex session right away
   - The checkout of `<repo>/.claude/worktrees/<id>` on the issue's branch runs in that tab, so a big repo's checkout shows progress instead of delaying the tab
   - Skipped for projects with `worktrees: false`, and for a worktree that already exists
3. **Starts `claude`** in the worktree with the launch prompt
   - The prompt holds the issue's title, URL, description and comments, plus the default steps: commit with the ID, push, open a PR titled with it. The agent doesn't need Linear access
   - If the checkout fails, Claude doesn't start
   - In a new worktree, the project's `setup` command runs first (e.g. `"setup": "./bootstrap-worktree.sh"`). Claude starts even if it fails, so the error stays on screen

A project's `repo` can also be a plain folder (not a git repo), for work with no code. The agent works in the folder directly, with the `launch-folder` prompt: no worktree, branch or PR.

**A folder of repos** (git repos directly inside it, like `~/code/acme/api` and `~/code/acme/web`) is a project too:

- The agent runs in the folder with the `launch-repos` prompt. `{{repos}}` lists each repo with its GitHub origin and default branch, read at each launch, so a new clone needs no config change
- Which repo does what goes in the folder's own `CLAUDE.md` or `AGENTS.md`. When it has neither, setup offers (off by default) to start an agent in a background tab that drafts `AGENTS.md` from each repo's README, plus a `CLAUDE.md` holding `@AGENTS.md`, for you to review. The folder usually isn't a git repo, so these files aren't versioned or shared
- Before changing a repo, the agent runs `alto worktree <repo>`. It makes `<repo>/.claude/worktrees/<id>` on the issue's branch, runs the project's `setup` there, and prints the path. `ALTO_ISSUE` in the pane says which issue
- alto records the repos each issue touched. PRs, Stats and cleanup cover every repo in the folder; `teardown` runs in each worktree; `M` merges all of the issue's PRs; `X` removes all its worktrees

The pane is labeled with the issue ID, and its status column follows Claude's own status reports.

**Per-project options:**

- **`teardown`** (e.g. `"teardown": "linctl dev stop"`) runs when alto auto-closes a finished agent, and again before it removes the worktree, so dev servers don't outlive the work. It only runs inside `.claude/worktrees/`, never in the main checkout
- **`"land": "local"`** or **`"pr"`** overrides the global [landing](#landing-locally) setting for this project
- **`"linctl": true`** is for repos that run dev stacks with `linctl dev` (linear-app). Sessions then shows each pane's local app port (`● :19200`, green once every service answers), and `o` on a pane opens it. Without a port, `o` opens the pane's issue

</details>

### Captain

`0`: a Claude Code tab that tells you what your agents need, passes your answers on, and files issues when you ask.

<details>
<summary>Details</summary>

- **One captain**, in its own Rex session labeled Captain. `0` (or **Captain** in `g`, or `alto captain`) starts it, or focuses it if it's open
- **Only relays with agents.** It reads agents' conversations, brings you their questions one at a time, and sends your answer. It never answers for you ([`prompts/captain.md`](prompts/captain.md))
- **Multiple-choice questions come to you.** When an agent asks one, the captain asks you the same question with the same options. It stays open in the agent's tab too, and the first answer wins. Works for Claude Code agents alto starts or resumes, unless your `agentCommand` has its own `--settings`
- **Offers PRs to review.** When an agent has finished and its PR passes checks with no conflicts, the captain offers to open it: Linear's review page (GitHub until Linear syncs it) in a [terminal-browser](https://github.com/zenbu-labs/terminal-browser) split beside the chat. What you type about it goes to the agent word for word, and the PR comes up again once it's updated. `cmd+shift+o` jumps to the agent's own tab. `cmd+shift+m` merges the PR after a y/N and puts the next ready one in its place; the captain itself can't merge
- **Tells you when any other agent needs you**, in a line each: it stopped on a question or finished without a PR, has a permission prompt open, hit an error, or its PR has failing checks or conflicts. Once per agent turn, and never for agents that are still working
- **Catches you up when you ask:** a line per agent, those that need you first, and a count of the ones working
- **Suggests one issue to start** when nothing needs you, or after you merge the last ready PR beside it. Starts it only if you say yes
- **Files issues and starts agents, when you ask.** It can read a Linear project's details and open issues, draft issues from them, and file them in your style (`linearStyle` and `guidelines`, like quick capture). Issues it came up with are shown to you first. Agents it starts open in the background and get the issue as written: `--task` is refused there
- **Can run only** `alto agents`, `alto ls`, `alto tail`, `alto send`, `alto questions`, `alto answer`, `alto reviews`, `alto review`, `alto needs`, `alto project`, `alto file` and `alto launch`, plus read-only commands Claude Code always allows. Anything else is refused without asking, `alto merge` and `alto close` included
- **Ignores your Claude Code settings and MCP servers**, which could allow more
- **Always Claude Code**, whatever **Default agent** is
- The first start asks you to trust the captain's own folder (`~/.local/state/alto/captain`), and whether to allow imports if your `~/.claude/CLAUDE.md` has any
- Permission prompts are answered in the agent's own tab. `alto send` refuses to type into an agent with a prompt open

</details>

### Landing locally

For work you review in the terminal instead of in a PR: agents commit without pushing, and `M` rebases the branch onto your local `main`.

<details>
<summary>Details</summary>

- **Turn it on:** Settings → **Landing** → Local (`"land": "local"`), or per project with `"land": "local"` in its `projects` entry. A project's own `land` wins
- **Needs a worktree in a single repo.** A folder of repos, a plain folder and `worktrees: false` keep PRs
- **Agents** get [`prompts/workflow-local.md`](prompts/workflow-local.md) instead of `workflow.md`: commit on the issue's branch with its ID, don't push or open a PR, leave nothing uncommitted. Applies to agents launched or resumed after the change
- **`M`** (or `cmd+shift+m` in the agent's pane, or `alto merge`) asks y/n with the commit count, then:
  - rebases the issue's branch onto the local default branch in its worktree
  - fast-forwards that branch: with `git merge --ff-only` where it's checked out (git refuses if that would overwrite your edits there), else by moving the ref
  - marks the issue Done, so auto-close and worktree cleanup take over as after a merged PR
- **Never fetches or pushes.** Push `main` yourself when you're ready
- **Refuses** while the agent is working or waiting on you, with uncommitted files, or with nothing to land
- **On conflicts** the rebase is aborted and nothing lands. `C` has the agent rebase onto local `main` and resolve them ([`prompts/fix-conflicts-local.md`](prompts/fix-conflicts-local.md))
- **Cleanup** counts commits on the local default branch as merged, so landed worktrees and branches are removed like merged ones

</details>

### Paused issues

`z` parks an issue: its agent closes, the worktree stays, and `enter` later resumes the conversation.

<details>
<summary>Details</summary>

- **`z`** closes the issue's agent pane (asking first if the agent is working or waiting on you) and moves the issue to a collapsed **Paused** section at the bottom of Issues, Backlog and Sessions. The worktree stays as it was
- **`Z`** shows the section
- **`enter`** on a paused issue unpauses it and resumes its Claude conversation; **`z`** just unpauses it
- **Stored locally:** pauses live in alto's `state.json`, not in Linear, so the issue's status doesn't change. A paused issue that goes Done or Canceled is dropped from Paused

</details>

### Finished issues

When an issue goes Done, alto closes its agent and cleans up the worktree, keeping anything unmerged.

<details>
<summary>Details</summary>

**Auto-close**

- When an issue goes Done or Canceled in Linear (say, its PR merged), alto closes its agent's pane within about 10 seconds (30 with `alto login` instead of an API key)
- Works wherever you merged: Linear, GitHub or `cmd+shift+m`
- If the agent was the tab's only pane, the whole tab closes, and the session too if that was its last tab
- Agents still working or waiting on you stay open until they settle
- Off: `"autoCloseDone": false`

**Resume**

- `enter` on a finished issue (e.g. under Today → Done since yesterday) resumes its Claude conversation in a new tab, without moving the issue back to In Progress
- alto pins each launch's Claude session ID (`--session-id`), so it knows which conversation to resume

**Worktree cleanup** (every 5 minutes)

- Removes worktrees of finished issues, along with their local branches
- Keeps a worktree while:
  - a pane is open in it
  - it has uncommitted files (untracked files identical to ones in the main checkout, like the `AGENTS.md` that `next dev` writes, don't count)
  - its commits aren't merged (by a merged PR or on `main`)
- Kept worktrees are reported once in the status line
- Resuming an issue whose worktree was removed rebuilds it at the same path from `main`
- Off: `"cleanWorktrees": false`

**Which worktrees count**

- Every worktree under `.claude/worktrees/` in a project's repo (or in each repo of a folder of repos), including ones alto didn't make (`claude -w`, agents, by hand)
- The issue comes from alto's launch record, else the folder or branch name (`eng-12`, `user/eng-12-…`)
- One with no issue is removed once its PR merges, or once it has no commits ahead of `main` and has sat idle for `staleWorktreeDays` (default 7)

**Stale worktrees**

- Unmerged or uncommitted work is never removed on its own. It's listed under **Stale worktrees** at the bottom of Sessions
- `x` removes one; the branch is kept if it has unmerged commits
- `W` removes them all at once. It checks every worktree right away (including ones cleanup would remove on its next run, and even with `"cleanWorktrees": false`), lists them in a single y/n, and removes nothing until you answer

**Close one by hand: `X`** on the issue, or on its pane in Sessions

- Closes its agent and any other pane open in the worktree (a dev server, lazygit). A tab whose panes all close goes too
- Runs the project's `teardown` and removes the worktree
- The y/n names what's lost: uncommitted files are deleted, and a branch with unmerged commits is kept
- `enter` later resumes the conversation in a rebuilt worktree

</details>

### Today

Tab 4: a morning brief of what needs you, what's ready to merge, and what's next.

<details>
<summary>Details</summary>

Tab 4 is a morning brief:

- **Needs you:** agents waiting on you or errored, and PRs with merge conflicts, failing checks or changes requested
- **Ready to merge:** open PRs with checks green
- **In progress** and **Up next** (top 3 Todo)
- **Done since yesterday:** completed issues and merged PRs

**Keys:** `enter` launches or focuses an issue, or opens a PR; `o` opens either.

**PRs** come from `gh` (must be logged in), limited to the GitHub remotes of the repos in your config, and of the repos inside a configured folder of repos.

**Brief view** (`←` `→`)

- Claude's written take on the same data, cached for the day; `R` rewrites it
- The day's first takes about a minute: Today shows the list until it's ready, and stays there if you've started using it
- Stays high-level: launch-blocking work, projects stalled 7+ days, and one line per project
- **`"briefCommands"`** on a project add numbers of your own:
  - each shell command runs in the project's repo when the brief is written, and its output goes into that project's facts as written
  - e.g. `["./scripts/traffic-summary.sh"]` printing `- Signups: 42 this week, up from 30`
  - a command that fails is reported in the facts instead

</details>

### Log

Tab 5: what got done each day, week and month, written by Claude from git, GitHub, Linear and Claude Code.

<details>
<summary>Details</summary>

Tab 5 is a look-back: what got done each day, rolled up by week and month.

**Keys:** `←` `→` switch Day, Week and Month · `[` `]` step back and forward · `R` rewrites · `D` signs off a day

**Facts**, saved per day in `~/.local/state/alto/logs/days/` so any log can be rewritten without re-fetching:

- **git:** your commits on any branch of each configured repo
- **GitHub:** PRs opened and merged
- **Linear:** issues created, completed and canceled
- **Claude Code:** interactive sessions in `~/.claude/history.jsonl`, by first prompt

**Logs**

- Written by `claude -p` (`logModel`, default sonnet) to `~/.local/state/alto/logs/` as `2026-11-07.md`, `2026-W45.md` and `2026-11.md`
- Rollups read the days' facts directly, not the daily logs
- A period with no activity gets a stub, with no model call
- A log written before its period ended shows "new activity" once the facts change; `R` brings it up to date

**Catch-up**

- On the first Linear poll of each day, alto writes yesterday's log and last week's and last month's rollups if they're missing
- The Today brief waits for yesterday's log and reads it
- Off: `"autoLog": false`

**Sign-off** (`D` on a Day)

- Rewrites the day as an editorial overview: the main story, what shipped, what's still open
- Adds its pace against the 7 days before: issues closed, tokens spent, PRs, commits, agent time, sessions (tokens and time come from the same transcripts as Stats)
- The header then says "signed off", and `R` keeps the editorial style

**From a shell:** `alto log [day|week|month] [YYYY-MM-DD] [--facts] [--rewrite] [--signoff]` prints a log, or its raw facts.

</details>

### Stats

Tab 6: issues done, PRs merged, tokens and agent time, by issue or project.

<details>
<summary>Details</summary>

Tab 6 is a dashboard of issues done, PRs merged, tokens and agent time.

**Layout**

- **Totals** for the range up top. The highlighted one is what the chart and table show (`m` cycles it)
- **Daily chart**, stacked by project (`c` hides it). Six projects get a color; the rest fold into Other. Today has no chart, since it's one day
- **Table** by issue or by project (`s`), biggest first. `enter` launches or focuses an issue's agent, `o` opens it in Linear
- **Footer:** all four numbers for the selected row, with its tokens split into input, cache write, cache read and output. Most of the total is usually cache reads
- `←` `→` switch Today, 7 days (default) and 30 days

**Where the numbers come from**

- **Tokens and agent time:** Claude Code's transcripts (`~/.claude/projects`)
  - the folder maps to a project, and the branch (or worktree folder) to an issue
  - agent time adds up the gaps between transcript events, leaving out pauses over 5 minutes
  - parallel sessions add up, so a day can show more agent time than wall time
- **Issues and PRs:** Linear and GitHub, as in Today
- **Cache:** per-transcript totals are kept in `~/.local/state/alto/usage-cache.json`, so only live sessions get re-read. They stay there after Claude prunes old transcripts

</details>

### Settings

Tab 7: change the agent, where PRs open, and a few automations in place.

<details>
<summary>Details</summary>

Tab 7 changes a few options in place, saved to `config.json` right away.

**Keys:** `j`/`k` picks a setting · `←` `→` or `enter` changes it · `a` adds a project (your projects are listed below)

- **Default agent:** Claude Code (`claude`). Sets `agentCommand`; any other command shows as Custom
  - Codex (`codex`), Pi (`pi`), OpenCode (`opencode --prompt`) and Antigravity (`agy -i`) are experimental: no pane status, resume, `C`/auto-fix conflicts or Stats
- **Claude CLI:** `claude` on your PATH by default. `enter` edits it: the full path of a Claude Code installed somewhere else or behind a wrapper (`claudePath`). Empty goes back to `claude`. An alias won't work; use the file it runs (`type claude` shows it)
- **Landing:** Pull request (default) or Local (`"land": "local"`). See [Landing locally](#landing-locally)
- **Open PRs in:** applies to `O` and PR rows in Today
  - GitHub (default)
  - Linear's review page (`"prTarget": "linear"`)
  - Linear's review page in a [terminal-browser](https://github.com/zenbu-labs/terminal-browser) split beside the issue's agent (`"prTarget": "terminal"`; beside alto when there's no agent)
  - A PR Linear hasn't synced opens on GitHub. `cmd+shift+r` in Rex opens GitHub, or with `terminal`, the split
- **Auto-open review:** off by default (`"autoOpenReview": true`)
  - When an agent's issue gets a PR and Linear has synced it, alto opens Linear's review page in a terminal-browser split beside the agent, without taking focus
  - Once per PR, recorded in `state.json`. PRs already up when you turn it on are skipped
  - Off while the [captain](#captain) is open: it offers PRs in its own tab
- **Auto-fix conflicts:** off by default (`"autoFixConflicts": true`)
  - On each Linear poll (every minute) alto checks your open PRs. When one has merge conflicts, it sends the issue's agent the same prompt as `C`, without taking focus. With no agent open, it starts one in a background tab
  - Once per conflict, recorded in `state.json` and cleared when GitHub reads the PR as mergeable again
  - Skips paused and finished issues, panes not running Claude, and agents waiting on you (retried on the next poll)
- **Browser splits:** Beside agent, or Maximized over the tab (`"zoomBrowser": true`; Rex's zoom toggles it back)
  - Applies to the PR with Terminal browser, to `cmd+shift+b`'s preview, and to auto-opened reviews
- **Backlog scope:** Mine (default), Unassigned or All (`"backlogScope"`): which backlog issues Backlog starts on. `v` switches it for the session; Unassigned and All add an assignee column
- **Demo mode:** off by default (`"demoMode": true`), for recording a walkthrough. See [Demo videos](docs/demo-video.md)
  - On: Issues, Backlog, Sessions, Today, `g` and the `@` picker in quick capture show only projects marked `"demo": true` in `projects`. Today shows the list without the brief
  - Off: those views hide demo projects
  - Stats, Log and background work (autoclose, cleanup, auto-open review, auto-fix conflicts) always cover every project

</details>

### Linear sign-in

An API key uses Linear's GraphQL API; `alto login` uses Linear's MCP server, a bit slower and with a few gaps.

<details>
<summary>Details</summary>

- **API key** (`LINEAR_API_KEY` set): alto uses Linear's GraphQL API
- **`alto login`:** goes through Linear's MCP server (`mcp.linear.app`) with a browser sign-in. Tokens are kept in the macOS Keychain (`alto-linear-mcp`), or on Linux in `~/.config/alto/linear-mcp.json`, readable only by you; `alto logout` removes them

The MCP path is about 2x slower, and loses a few things the MCP doesn't expose:

- Linear's manual order within a priority (issues sort by last update instead)
- Status colors (alto's defaults are used)
- PR links on issues come only from `gh` (see below)
- Sub-issue progress counts only sub-issues assigned to you that are open or closed in the last 30 days

Either way, an issue with no PR linked in Linear (e.g. without its GitHub integration) gets its PRs from `gh`: your open ones, and ones merged in the last 90 days (at most 100), matched by the issue ID in the branch or title.

</details>

### From scripts and agents

alto's actions also run without the screen, for scripts and other agents. Add `--json` for one JSON object per call.

```sh
alto ls --json                           # my open issues, with agent state and pauses
alto agents --json                       # open issue agents and their state
alto launch SIDE-12 --bg                 # start (or resume) an agent in the background
alto send SIDE-12 "rebase on main"       # type into its Claude pane
alto tail SIDE-12 -n 5                   # last turns of its conversation
alto questions                           # agents' open multiple-choice questions
alto answer SIDE-12.a3f0 "Postgres"      # answer one (an argument per question)
alto reviews                             # agents' PRs ready to review
alto review SIDE-12                      # open its PR beside the captain
alto needs                               # agents that need you for anything else: prompts, errors, unready PRs, stops
alto project "Marketing Site"             # its details and open issues; no name lists the projects in alto
alto file "Retry failed uploads" --parent SIDE-12   # file an issue in SIDE-12's team and project
alto edit SIDE-13 --title "Retry uploads" -d -   # retitle, replace the description from stdin
alto comment SIDE-12 "PR is up"          # comment on an issue (or pipe Markdown in)
alto pause SIDE-12 / resume SIDE-12
alto new "Tide Pool" --yes                # add a project, creating its folder, GitHub repo and Linear project
alto captain --bg                        # start the captain in the background
alto close SIDE-12 --yes / merge SIDE-12 --yes
```

<details>
<summary>Details</summary>

- Each verb does what its key does in alto: `launch` is enter (resumes a paused or finished issue, focuses an open one), `pause` is `z`, `close` is `X`, `merge` is `M` (with local landing, it lands)
- `--task "<text>"` replaces the launch prompt (the "Launched by alto" note is still appended); on a resume it's sent as the next message
- `pause` (on a working or waiting agent), `close`, `merge` and `new` (when it creates something) ask y/N in a terminal; elsewhere they need `--yes`
- `file`, `edit` and `comment` go through alto's own Linear connection, so agents in harnesses without Linear tools can file follow-ups and comment. `file` takes the team and project from `--team`/`--project`, else `--parent`'s, else the agent's issue's (`ALTO_ISSUE`, skipped when `--team` is given); `-d -` reads the description from stdin
- On failure: exit code 1, and with `--json`, `{"ok": false, "error": "…"}`
- alto and these commands share `state.json` under a lockfile, so neither overwrites the other's changes. A pause from the CLI shows in alto within a few seconds

</details>

## Customizing

Three layers, each optional:

1. **Defaults** live in code. A fresh install works with just a `projects` list.
2. **`config.json`** (`~/.config/alto/config.json`) holds the keys you change. The Settings tab and `alto init` write it for you; edit it by hand for the rest.
3. **Prompt files** in `~/.config/alto/prompts/` replace the built-in prompts one at a time.

To go further (another tracker, terminal or agent), see [Architecture](docs/architecture.md#customizing).

### config.json

The first run writes `~/.config/alto/config.json` with an empty `projects` list, which maps Linear team/project → repo → Rex session label. Other settings stay defaults in code, so only the keys you change are written. Edits made while alto is open apply right away, no restart; if the file is invalid, alto keeps the last good config and shows what's wrong until it's fixed. State is kept in `~/.local/state/alto/`.

```json
{
  "projects": [
    { "team": "ENG", "repo": "~/code/api", "session": "API" },
    { "team": "WEB", "project": "Marketing Site", "repo": "~/code/site", "session": "Site", "briefCommands": ["./scripts/traffic.sh"] }
  ],
  "guidelines": ["~/notes/linear-style.md"]
}
```

**Teams or projects.** An entry is a whole Linear team (no `project`) or one project in it, and the two mix. A team entry holds every issue in the team, with a project or without, except those in a project that has its own entry. So if you work by team, add the team. If one of its projects has its own repo, add that project too. In `alto init` and **Add a project**, every team gets a row above its projects, even when all your issues there have a project. That row reads **whole team**, or **rest of team** once one of its projects is picked, and counts the issues it would take. Inside a team, Issues shows each issue's Linear project after the session name (`Platform · Billing`).

<details>
<summary>Validation, workflow rules and every other key</summary>

**Validation**

- alto checks the file against [`config.schema.json`](config.schema.json) on launch and exits with each bad field named (`projects[0].team: must be string`, `autoCloseDon: unknown key`)
- It writes a `"$schema"` key pointing at that file, so editors autocomplete and flag typos as you type
- After changing the `Config` type, run `npm run schema`

**Workflow rules** for agents and quick capture, in two parts:

- **Linking rules** ([`prompts/workflow.md`](prompts/workflow.md)), always on: work on the issue's branch, put its ID in commits and the PR title, no `Fixes` line
- **Style rules**, from `"linearStyle"` (chosen in `alto init`):
  - `"alto"` (default, [`prompts/workflow-style.md`](prompts/workflow-style.md)): read the issue first, tick its checklist, before and after screenshots for visible changes, comment when done, and how capture titles, labels and files issues
  - `"none"`
  - `{ "file": "~/notes/linear.md" }` to inline your own instead
- Override either prompt like any other. `"guidelines"` adds more files on top for capture (title style, team table…)

**Behavior**

- **`"groupIcons": false`** drops the icon before each title in status groups (Issues, and Sessions grouped by agent or Linear status), for a more minimal view
- **`"captureAutoStart": true`** makes quick capture start work on new issues by default (`tab` still flips it per note). Sub-issues it files aren't started; their parent's agent covers them
- **`"issuesScope": "cycle"`** starts Issues on your teams' current cycle instead of your own issues (`v` switches for the session). Also in Settings
- **`"subIssuesOnly": true`** starts Issues and Backlog with sub-issues only (`F` flips it). Each parent is swapped for its open sub-issues assigned to you, flat under their own status; a parent with none, or a paused one, stays as it is
- **`"editor": "cursor"`** sets what `cmd+shift+e` opens a worktree with (Finder if unset; on Linux, nvim in a split beside the agent)

**Feedback (`f`)**

- Sends feedback about alto to its maintainer. Your own `claude -p` drafts the issue from your note
- The note, any dragged-in images (PNG, JPEG, GIF, WebP, up to 4) and the context line shown in the modal go to a small hosted endpoint that files it in the maintainer's Linear
- **`"feedbackUrl"`** points `f` at another endpoint, or `false` turns it off
- **`"feedback": { "team": "SIDE", "project": "Alto" }`** files it with your own Linear instead, in that team and project whatever the note says

**`"homeKeys"`**

Adds Rex keys that jump back to alto, on top of `ctrl+0`. None are bound by default, since they can replace Rex's own shortcuts or need a key not everyone has. Run `rex config reload` after changing it. For example:

- `"cmd+p"`: replaces any app shortcut on cmd+p
- `"cmd+enter"`: replaces Rex's Split Best Fit shortcut
- `"cmd+ctrl+alt+shift+1"`: hyper+1, if you have a Hyper key (e.g. Raycast's caps lock)

**Other keys and their defaults** (all in [`src/config.ts`](src/config.ts)):

| Key | Default | |
|---|---|---|
| `agentCommand` | `"claude {prompt}"` | Command run in new agent tabs (Settings → Default agent) |
| `claudePath` | `"claude"` | Claude Code CLI, for one installed elsewhere or behind a wrapper: a full path or a command on PATH (Settings → Claude CLI, or `p` in `alto init`). Not an alias: use the path it points to |
| `land` | `"pr"` | How work lands: `pr`, or `local` (no push or PR; `M` rebases onto the local default branch). A project's own `land` wins (Settings → Landing) |
| `prTarget` | `"github"` | Where PRs open: `github`, `linear` or `terminal` |
| `autoCloseDone` | `true` | Close a finished issue's agent |
| `cleanWorktrees` | `true` | Remove finished issues' worktrees |
| `staleWorktreeDays` | `7` | Idle days before a worktree with no issue is removed or listed as stale |
| `autoLog` | `true` | Write missing logs in the background |
| `autoOpenReview` | `false` | Open a PR's Linear review beside its agent (Settings) |
| `zoomBrowser` | `false` | Browser splits maximized instead of beside the agent (Settings) |
| `demoMode` | `false` | Show only projects marked `"demo": true`; off hides them (Settings) |
| `captureModel` / `briefModel` / `logModel` | `haiku` / `sonnet` / `sonnet` | Models for quick capture, the Today brief and logs |

**Per project:** `project` (omit to match the whole team), `worktrees`, `setup`, `teardown`, `linctl`, `briefCommands` and `demo` (see [Launching](#launching) and [Today](#today)).

</details>

### Prompts

Every prompt alto sends to Claude is a file in [`prompts/`](prompts). Copy one to `~/.config/alto/prompts/` with the same name to replace it.

<details>
<summary>Details</summary>

**The prompts** in [`prompts/`](prompts):

- **Agents:** `launch` (`launch-checkout` for `worktrees: false`, `launch-folder` for a plain folder, `launch-repos` for a folder of repos), `launch-alto` (appended to each: alto manages the pane and worktree, and its agent commands), `workflow` (`workflow-local` with local landing), `workflow-style`, `fix-conflicts` (`fix-conflicts-local`)
- **Captain:** `captain` (its system prompt)
- **Setup:** `draft-agents` (drafts a folder of repos' `AGENTS.md`)
- **Today:** `brief`
- **Quick capture and feedback:** `capture`, `feedback`
- **Log:** `log-day`, `log-rollup`, `log-signoff`, plus the `log-rules` they share

**Overriding one**

- Copy it to `~/.config/alto/prompts/` with the same name and edit it
- Your copy replaces the built-in and is read on each use, so no restart is needed

**Placeholders**, filled in when the prompt is sent. Each file shows the ones it gets:

- **Launch prompts:** `{{id}}`, `{{title}}`, `{{url}}`, `{{branch}}`, `{{worktree}}`, `{{description}}`, `{{comments}}` and `{{workflow}}`. alto fetches the description and comments only if the prompt uses them
- **Capture:** `{{workflow}}` and `{{guidelines}}`
- **Brief and logs:** `{{facts}}`
- An unknown placeholder is left as written

</details>

### Status line

Optional: show the issue, its status and the agent-pane keys in Claude Code's status line.

<details>
<summary>Setup</summary>

Shows the issue ID, its Linear status and these keys in an agent's Claude Code status line:

```
SIDE-35 · In Progress · ⌘⇧ i issue · r PR · e editor · g lazygit · b preview · m merge · x close
```

The npm package also installs the `alto-statusline` helper. Call it from your status line script with the session ID from its stdin:

```sh
# in ~/.claude/statusline-command.sh:
hint=$(alto-statusline "$(echo "$input" | jq -r .session_id)")   # empty outside alto agents
```

</details>

## What alto reads and sends

Everything runs on your Mac. alto sends text to Claude only through `claude -p` under your own Claude Code account, and every prompt is a file in [`prompts/`](prompts). Two exceptions: `f` sends feedback to a hosted endpoint unless you turn it off (see [`"feedbackUrl"`](#customizing)), and anonymous [telemetry](#telemetry) counts launches.

<details>
<summary>What it reads, and what each prompt sends</summary>

**What it reads** (besides Linear, GitHub via `gh`, and Rex):

- **Claude Code transcripts** (`~/.claude/projects/**/*.jsonl`) for Stats and the sign-off's pace: token counts, timestamps, folder and branch. Totals are cached in `~/.local/state/alto/usage-cache.json`
- **`~/.claude/history.jsonl`** for the Log: each interactive session's first prompt (up to 160 characters), prompt count and time
- **git** in each configured repo: your commits, for the Log
- **`briefCommands`** output, for the Today brief

**What each prompt sends**, only through `claude -p` on your machine, under your own Claude Code account:

| Prompt | Sends | Model |
|---|---|---|
| Today brief | Your issues and PRs per project, `briefCommands` output and yesterday's log | `briefModel` |
| Logs and sign-off | The day's facts: commits, PRs, Linear issues, sessions' first prompts; the sign-off adds token and agent-time totals | `logModel` |
| Quick capture | Your note, matching Linear issues, your project list, the workflow and `guidelines` files. No tools or MCP servers | `captureModel` |

Agents get the launch prompt (the issue's title, URL, description and comments) like any Claude Code session. The captain, also one, reads your open issues' titles, your agents' conversations, and the details of projects you ask it about. Every prompt is a file in [`prompts/`](prompts), so you can read exactly what's sent.

When quick capture or feedback fails, the prompt and Claude's raw reply are saved locally to `~/.local/state/alto/logs/capture/`, one file per failure.

</details>

### Telemetry

alto sends one anonymous event a day, the first time you open it that day, so we know how many people use it and whether they come back. It's on by default; alto says so the first time it opens. This is every field:

| Field | Example | What it is |
|---|---|---|
| `installId` | `3f2c…-…` | A random UUID made on first run. Not tied to you, your machine or your accounts |
| `event` | `launched` | Always `launched`, at most once a day |
| `version` | `0.2.1` | alto's version |
| `os` | `darwin` | Node's `process.platform` |

Nothing else: no issues, repos, paths, prompts or Linear data. It goes to `usealto.dev` in the background with a 3-second timeout, failures are ignored, and the endpoint doesn't store IP addresses.

```sh
alto telemetry status    # on or off, and your install ID
alto telemetry disable   # or enable
```

The choice and the ID are kept in `~/.config/alto/telemetry.json`. Nothing is sent when `DO_NOT_TRACK=1`, `ALTO_TELEMETRY_DISABLED=1` or `CI` is set.

## From your phone

Use alto from your phone through Rex and Tailscale.

<details>
<summary>Setup</summary>

Rex's server can join your tailnet as its own device (`rex`), so the Mac doesn't need the Tailscale app.

1. `rex server tailscale on`, then open the sign-in link it prints (also in `rex server status`)
2. In the [Tailscale admin](https://login.tailscale.com/admin/dns), turn on MagicDNS and HTTPS Certificates. If you turned them on after step 1, run `rex server tailscale off && rex server tailscale on`
3. On the phone, sign in to the Tailscale app with the same account, then in Rex tap **Pair via QR Code** and scan `rex server tailscale pair`

- **After a restart:** it stays on until the Rex server restarts. Run `rex server tailscale on` again; the node keeps its sign-in
- **Compact layout:** below 72 columns alto shows a one-line header, and Issues and Sessions rows show just the ID or pane name, title and agent icon. The footer under the list has the rest

</details>

## Recording videos

`scripts/record` and `scripts/autozoom` record the screen and zoom into each action, for demos.

<details>
<summary>Usage</summary>

- **`scripts/record`** records the screen and the keys you press
- **`scripts/autozoom`** then zooms into each action, like Screen Studio, and shows the keys as badges
- **Needs** ffmpeg. `record` also needs Xcode's command line tools (for `swiftc`) and your terminal allowed under Screen Recording and Input Monitoring

```sh
scripts/record demo             # ctrl+c to stop → demo.mov, demo.keys.jsonl
scripts/autozoom demo.mov --check   # one frame per action: changed area in cyan, zoom in red
scripts/autozoom demo.mov           # → demo.zoomed.mp4
```

**How it picks the shots**

- With the key log, only changes that follow a keypress count, so an agent finishing or a notification doesn't move the camera
- A change that fills the screen (a new view, switching tabs) shows the whole window
- A local one (moving through a list) zooms in, and the camera stays put while the next actions land in view
- Without a key log, it works on any recording by guessing actions from what changes
- The key log holds everything typed while recording, passwords included

**Options**

- `--no-badges`: zoom without showing keys
- `--area x,y,w,h`: only look for actions here, in video pixels, and frame it
- `--ignore x,y,w,h`: skip changes here (repeatable)
- `--zoom` (max scale, default 2.2), `--hold` (seconds before zooming back out, default 2.5), `-o` (output path)

</details>

## Docs

- [Architecture](docs/architecture.md): how Linear, Rex and Claude Code fit together, the task lifecycle, and where to customize or fork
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

## License

[MIT](LICENSE)
