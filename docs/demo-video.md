# Walkthrough video

A 3-5 minute screen recording of alto. Script below; `npm run demo` sets up the demo and resets it between takes.

## Real tasks or a demo project

A demo project, on your real alto with **Demo mode** on. Issues, Backlog, Sessions and Today then show only the seeded **Alto Demo** project, so every take looks the same and nothing private is on camera.

- Agents on real work take too long, and their diffs and PRs go on camera
- Demo issues are tiny (one static page, no build or tests), so an agent opens its PR in about a minute
- Stats stays real: it reads Claude Code transcripts, so it needs real history. Check the project and issue names there are fine to show, or skip scene 7

The demo is a GitHub repo `alto-demo` with Tempo, a one-page focus timer, plus a Linear project `Alto Demo` in `SIDE`. It also adds a `Demo` session to `config.json`.

## Setup (once)

```sh
npm run demo -- setup
```

This creates `~/Projects/personal/alto-demo` and its private GitHub repo, tagged `demo-seed`. It also creates the Linear project, adds the config row and seeds the issues. Then:

- Linear → Settings → Integrations → GitHub: check the integration can see `alto-demo`. Without it, PRs don't link to issues and auto-open review doesn't fire
- Settings tab (7): **Open PRs in** Terminal browser, **Auto-open review** on, **Browser splits** Beside agent, **Demo mode** on (hides every project but Demo; Stats still shows them all)
- Restart alto so it reads the new config row

`npm run demo -- teardown` cancels the demo issues and removes the config row. The repo and the Linear project stay.

## Before each take

```sh
npm run demo -- reset
```

This cancels leftover demo issues, so alto closes their panes. It also closes open PRs, removes worktrees and branches, force-pushes `main` back to `demo-seed` and seeds fresh issues.

- Close stray tabs in Rex; Do Not Disturb on; hide the menu bar clock
- Font size up 2 steps; window around 1600×1000 so a split stays readable
- `r` in alto to refresh; check the six demo issues show

Seeded issues (newest first in Todo, which is the order they appear):

| Issue | Status | Used in |
|---|---|---|
| Add a dark mode toggle | Todo | 1, 5, 6 |
| Show today's date in the header | Todo | 2 |
| Add a keyboard shortcut to start the timer | Todo | 4 |
| Launch v1 (Add a favicon, Write the README, Add Open Graph tags) | Todo | 0 (sub-issues) |
| Remember the last timer length | Backlog | 4 |
| Play a sound when the timer ends | Backlog | |

## Script (~4 min)

Each scene lists what to press, then what to say. Times are cumulative.

### 0. Open: what alto is (0:00-0:25)

Issues tab (1). `space` on Launch v1 to show its sub-issues, `space` again.

> This is alto, a command center for running Claude Code agents on Linear issues. Linear is the source of truth: these are my issues, grouped by status. Each project maps to a repo and a session in Rex, my terminal.

### 1. Run a task (0:25-1:00)

`enter` on **Add a dark mode toggle**. The tab opens in the Demo session, the worktree checks out and Claude starts. Let it run for 5 seconds, then `ctrl+0` back to alto. `3` for Sessions.

> Enter launches an agent. alto moves the issue to In Progress, makes a git worktree on the issue's branch, and opens Claude in a new tab in that project's session, with the issue as its prompt. Sessions organize themselves by project, and each pane shows what its agent is doing.

### 2. Start one in the background (1:00-1:20)

`1`, `b` on **Show today's date in the header**. Stay on alto; its row turns to working.

> b starts one without leaving alto. I can queue up several and keep triaging.

### 3. Capture a new issue and start it (1:20-1:55)

`n`. Type `@Alto` and pick **Alto Demo**, then: `the reset button doesn't stop the timer`. Press `tab` so it shows auto-start, then `enter`. Wait for the new issue to appear and start.

> n is quick capture. I write a rough note, pick the project with @, and Claude files it as a proper Linear issue with a title, description and label. Tab tells alto to start work on it as soon as it exists.

### 4. Change status and project (1:55-2:20)

`s` on **Add a keyboard shortcut to start the timer**, pick Backlog. `2` for Backlog to show it there. `P` on **Remember the last timer length** to show the project picker, then `esc` (moving it out of Alto Demo would hide it in Demo mode).

> Triage happens here too. s changes status, P moves an issue to another project, and Linear updates right away. Backlog is its own tab, so the main list stays about what's next.

### 5. PR ready (2:20-3:00)

`ctrl+0`, then `enter` on **Add a dark mode toggle** to focus its agent. When it opens the PR, Linear's review page opens in a terminal-browser split beside it, without taking focus. Scroll the diff a little.

> When an agent opens its PR, alto opens the review in Linear, right beside the agent, in a browser inside the terminal. I can read the diff and tell the agent what to change without switching apps.

If the PR isn't up yet, cut here and resume when it is.

### 6. Merge, and the session closes (3:00-3:30)

In the agent pane: `cmd+shift+m`, `y`. Within about 10 seconds the issue goes Done and the tab closes. `ctrl+0`, `4` for Today: it's under Done since yesterday.

> Cmd-shift-M merges the PR from the agent's pane. Linear marks the issue Done, and alto closes the agent and its tab by itself, and removes the worktree a few minutes later. Nothing to tidy up.

### 7. Stats (3:30-3:55)

`6` for Stats. `→` to 30 days. `m` through issues, PRs, tokens and agent time; `s` to switch the table to by-project.

> Stats shows what all this adds up to: issues done, PRs merged, tokens and agent time, by project and by issue, read from Claude Code's own transcripts.

### 8. Close (3:55-4:10)

Back to Issues (1).

> That's alto: pick an issue, hand it to an agent, review and merge, and let it clean up after itself.

## Cut list if running long

Drop in this order: the `P` half of scene 4, Today in scene 6, the sub-issue toggle in scene 0.
