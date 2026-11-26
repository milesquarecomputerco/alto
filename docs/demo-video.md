# Demo videos

Two cuts from the same footage:

- **Walkthrough** (~4 min, narrated): every scene below
- **Short** (~60s, silent, captions): scenes 1, 2, 3 and 6, sped up. For the README and sharing

The story: one person, a landing page with five empty sections and two bugs, and six agents working at once. Merged PRs show up on the page live.

`npm run demo` sets up the demo and resets it between takes.

## Real tasks or a demo project

A demo project, on your real alto with **Demo mode** on. Issues, Backlog, Sessions and Today then show only the seeded **Alto Demo** project, so every take looks the same and nothing private is on camera.

- Agents on real work take too long, and their diffs and PRs go on camera
- Demo issues are small and touch separate files, so agents open PRs in a minute or two and they merge in any order
- Stats stays real: it reads Claude Code transcripts, so it needs real history. Check the project and issue names there are fine to show, or skip scene 7

## The demo app: Kettle & Comet

A landing page for a made-up coffee subscription, in the GitHub repo `alto-demo`. It's static (no build, no tests), and each section is a stub in its own `sections/<name>.js` + `.css`, already linked from `index.html`. Five agents can build five sections without touching the same lines.

It ships with two visible bugs:

- The logo is squashed wide (seeded as an issue)
- The header's Subscribe button links to `#pricng`, so it goes nowhere (not seeded; you file it on camera in scene 3)

`npm run demo -- serve` serves the main checkout at http://localhost:4321. It pulls `main` every 3 seconds and reloads the page, so each merge shows up by itself.

## Setup (once)

```sh
npm run demo -- setup
```

This creates `~/Projects/personal/alto-demo` and its private GitHub repo, tagged `demo-seed`. It also creates the Linear project `Alto Demo` in `SIDE`, adds a `Demo` session row to `config.json` and seeds the issues. Then:

- Linear → Settings → Integrations → GitHub: check the integration can see `alto-demo`. Without it, PRs don't link to issues and auto-open review doesn't fire
- Settings tab (7): **Open PRs in** Terminal browser, **Auto-open review** on, **Browser splits** Beside agent, **Auto-fix conflicts** on (in case two section agents both touch `style.css`), **Demo mode** on (hides every project but Demo; Stats still shows them all)
- Restart alto so it reads the new config row

`npm run demo -- teardown` cancels the demo issues and removes the config row. The repo and the Linear project stay.

Each setup or reset seeds 10 new issues in `SIDE` and cancels the old ones. To keep them out of `SIDE`, run with `DEMO_TEAM=<key>` for a throwaway team.

## Before each take

```sh
npm run demo -- reset
```

This cancels leftover demo issues, so alto closes their panes. It also closes open PRs, removes worktrees and branches, force-pushes `main` back to `demo-seed` and seeds fresh issues.

- In a spare Rex tab: `npm run demo -- serve`
- In alto's tab, split right and run `terminal-browser open http://localhost:4321`. alto stays on the left, the page on the right
- Close stray tabs in Rex; Do Not Disturb on; hide the menu bar clock
- Font size up 2 steps; window around 1600×1000 so a split stays readable
- `r` in alto to refresh; check the demo issues show

Seeded issues (newest first in Todo, which is the order they appear):

| Issue | Status | Scene |
|---|---|---|
| Build the Kettle & Comet landing page | Todo | 0 |
|   Build the hero section | Todo (sub) | 1, 5, 6 |
|   Build the how-it-works / pricing / testimonials / FAQ section | Todo (sub) | 2, 6 |
| Fix the stretched logo in the header | Todo | 2, 6 |
| Add a newsletter signup | Todo | 4 |
| Add a gift subscription option | Backlog | 4 |
| Translate the site to Spanish | Backlog | |

## Script (~4 min)

Each scene lists what to press, then what to say. Times are cumulative.

### 0. Open: what alto is (0:00-0:25)

Issues tab (1), page on the right. `space` on **Build the Kettle & Comet landing page** to show its five sections.

> This is alto, a command center for running Claude Code agents on Linear issues. Linear is the source of truth: these are my issues, grouped by status. On the right is the site we're building, a landing page that's all placeholders, with a squashed logo.

### 1. Run a task (0:25-0:55)

`enter` on **Build the hero section**. The tab opens in the Demo session, the worktree checks out and Claude starts. Let it run for 5 seconds, then `ctrl+0` back to alto.

> Enter launches an agent. alto moves the issue to In Progress, makes a git worktree on the issue's branch, and opens Claude in a new tab with the issue as its prompt.

### 2. Fan out (0:55-1:25)

`b` on each of the other four sections, then on **Fix the stretched logo in the header**. `3` for Sessions: six agents, all under Demo, each showing what it's doing.

> b starts one without leaving alto. Five more agents, one per section plus the logo bug, all running at once. Sessions organize themselves by project, and each pane shows what its agent is doing.

### 3. Spot a bug, file it, start it (1:25-2:00)

Click **Subscribe** on the page: nothing happens. `1`, then `n`. Type `@Alto` and pick **Alto Demo**, then: `the subscribe button in the header doesn't go anywhere`. `tab` so it shows auto-start, then `enter`. Wait for the new issue to appear and start.

> That Subscribe button is dead. n is quick capture: I write a rough note, pick the project with @, and Claude files it as a proper Linear issue with a title, description and label. Tab tells alto to start an agent on it as soon as it exists. That's seven.

### 4. Triage (2:00-2:20)

`s` on **Add a newsletter signup**, pick Backlog. `2` for Backlog to show it there. `P` on **Add a gift subscription option** to show the project picker, then `esc` (moving it out of Alto Demo would hide it in Demo mode).

> Triage happens here too. s changes status, P moves an issue to another project, and Linear updates right away.

### 5. PR ready (2:20-2:50)

`1`, then `enter` on **Build the hero section** to focus its agent. When it opens the PR, Linear's review page opens in a terminal-browser split beside it, without taking focus. Scroll the diff a little.

> When an agent opens its PR, alto opens the review in Linear, right beside the agent, in a browser inside the terminal. I can read the diff and tell the agent what to change without switching apps.

If the PR isn't up yet, cut here and resume when it is.

### 6. Merge, and the page fills in (2:50-3:30)

In the agent pane: `cmd+shift+m`, `y`. Within about 10 seconds the issue goes Done and the tab closes. `ctrl+0`: the hero is on the page. Then merge the rest as their PRs land (cut between them): sections fill in, the logo straightens, Subscribe scrolls to pricing.

> Cmd-shift-M merges the PR from the agent's pane. Linear marks the issue Done, and alto closes the agent and its tab by itself. Seven agents, seven PRs, and the page comes together. Nothing to tidy up.

### 7. Stats (3:30-3:55)

`6` for Stats. `→` to 30 days. `m` through issues, PRs, tokens and agent time; `s` to switch the table to by-project.

> Stats shows what all this adds up to: issues done, PRs merged, tokens and agent time, by project and by issue, read from Claude Code's own transcripts.

### 8. Close (3:55-4:10)

`4` for Today: everything under Done. Scroll the finished page.

> That's alto: pick issues, hand them to agents, review and merge, and let it clean up after itself.

## Short cut (~60s)

Same footage, silent, one caption per shot. Speed up the waits (agents working, PRs landing) 4-8×.

| Shot | Footage | Caption |
|---|---|---|
| 1 | Scene 0: the issues and the empty page | Linear issues in, a page to build |
| 2 | Scene 1: `enter` on hero | Enter starts an agent on an issue |
| 3 | Scene 2: `b` × 5, then Sessions | Six agents at once |
| 4 | Scene 3: dead Subscribe → `n` | Spot a bug, file it, start it |
| 5 | Scene 5: PR review beside the agent | Review the PR beside the agent |
| 6 | Scene 6: merges, page fills in (time-lapse) | Merge, and the session closes itself |
| 7 | The finished page | alto |

## Recording and editing

Record each take with `scripts/record`, then run `scripts/autozoom` to zoom into each action and show the keys as badges (see [Recording videos](../README.md#recording-videos)). Keep alto's window on the main screen: `record` captures only that one.

```sh
scripts/record take1                  # ctrl+c to stop → take1.mov, take1.keys.jsonl
scripts/autozoom take1.mov --check    # one frame per action: check the zooms before rendering
scripts/autozoom take1.mov            # → take1.zoomed.mp4
```

- **Badges replace most captions.** They already show `enter`, `b` and `⌘⇧M`, so short-cut captions only need to say why (the table above)
- **Background changes don't move the camera.** With a key log, only changes right after a keypress count. Agents streaming output and the page reloading after a merge stay at full window, which is the framing you want for the page filling in
- **Mouse clicks aren't logged.** Clicking Subscribe in scene 3 won't zoom; the `n` after it will
- If the page split pulls the zoom away from alto, rerun with `--ignore x,y,w,h` over the split

Then cut the zoomed takes with ffmpeg:

```sh
# Trim a scene (copy, no re-encode)
ffmpeg -ss 0:25 -to 0:55 -i take1.zoomed.mp4 -c copy scene1.mp4
# Speed up a wait 6×
ffmpeg -i wait.mp4 -filter:v "setpts=PTS/6" -an wait-fast.mp4
# Join scenes listed in scenes.txt (file 'scene1.mp4' per line)
ffmpeg -f concat -safe 0 -i scenes.txt -c copy short.mp4
# Web-sized mp4 for GitHub (drag into the editor so it plays inline)
ffmpeg -i short.mp4 -vf "scale=1600:-2" -c:v libx264 -crf 23 -preset slow -pix_fmt yuv420p -movflags +faststart -an short-web.mp4
```

Captions and the voiceover are easiest in iMovie.

## Cut list if running long

Drop in this order: the `P` half of scene 4, Today in scene 8, the sub-issue toggle in scene 0.
