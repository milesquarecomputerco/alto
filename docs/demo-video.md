# Demo videos

Two cuts from the same footage:

- **Walkthrough** (~4 min, narrated): every scene below
- **Short** (~60s, silent, captions): scenes 1-5, sped up. For the README and sharing

The story: one person, two products with bugs to fix, a coffee site and an iPhone app, and seven agents working on both at once. Merged PRs show up live on the page and in the simulator.

`npm run demo` sets up the demos and resets them between takes. There are two, each a Linear project in the `DEMO` team with its own repo: **Kettle & Comet**, a coffee site, and **Lull**, an iPhone screen time app. The script uses both.

## Real tasks or demo projects

Demo projects, on your real alto with **Demo mode** on. Issues, Backlog, Sessions and Today then show only the seeded demo projects, so every take looks the same and nothing private is on camera.

- Agents on real work take too long, and their diffs and PRs go on camera
- Demo issues are small and touch separate files, so agents open PRs in a minute or two and they merge in any order
- Stats stays real: it reads Claude Code transcripts, so it needs real history. Check the project and issue names there are fine to show, or skip Stats in scene 6

## Kettle & Comet (coffee)

The site of a made-up coffee subscription, in the GitHub repo `alto-demo`. It starts finished: a hero with a roast picker, a pricing turntable, a quote and an FAQ. Static (no build, no tests); its files live in [`scripts/demo/kettle-comet`](../scripts/demo/kettle-comet) and `setup`/`reset` copy them into the repo. To check a change without a reset, `npm run demo -- site <dir>` writes each seed to `<dir>/<demo>`.

The issues are features to add and bugs planted in the site, each in its own file, so agents work in parallel and merge in any order:

| Planted bug | Where |
|---|---|
| Night Shift (dark roast) shows the Kochere bag | `js/roasts.js` |
| The 1kg plan shows $32 instead of $60 | `js/pricing.js` |
| The logo dot is squashed into an oval | `style.css` |
| The header's Subscribe link goes to `#pricng` (not seeded: filed on camera in scene 2) | `index.html` |

`npm run demo -- serve coffee` serves the main checkout at http://localhost:4321. It pulls `main` every 3 seconds and reloads the page, so each merge shows up by itself.

### Design

Decided in a prototype round (SIDE-206):

- **Quiet**: one idea per screen, centered, two type sizes, grey-vs-black text for hierarchy, one button in view. Helvetica throughout, a solid black dot for the logo
- Photos are kraft bags on a flat warm-grey backdrop that matches the page (`#f5f2ed`), so the bags stand on the page. Generated with gpt-image-2 from label art rendered in HTML, so every word on the label is exact
- Roasts switch with three dots in the roast's color; the bag cross-fades and rises in
- Pricing is a turntable: the selected size in front, the others behind (scale 0.51, 53% tucked, faded into the page with a veil cut to the bag's outline), on a spring (600ms, bounce 0.22)
- Rejected: a Pino-style dark video treatment (wrong target: the site, not the video), Susan Kare pixel icons (didn't read as premium), an orange-accent paper/serif look, dark "Orbit", "Shelf" catalogue, Swiss "Spec" sheet, Split sticky-photo and Gallery layouts (each more device than the page needs), and per-roast background palettes (too loud)

## Lull (screen time)

A made-up screen time app for iPhone, in SwiftUI, in the GitHub repo `alto-demo-lull`: today's total, a seven-day chart and time per app against its limit. Usage is made up in `Usage.swift`. Its files live in [`scripts/demo/lull`](../scripts/demo/lull). `Lull/` is a synchronized folder, so agents add Swift files without touching `project.pbxproj` and PRs don't conflict on it.

| Planted bug | Where |
|---|---|
| Durations gain an hour: 45m shows as 1h 45m | `Format.swift` |
| The chart highlights the first day instead of today | `WeekChart.swift` |
| Apps are listed least-used first | `AppList.swift` |

`npm run demo -- serve screentime` builds the main checkout and runs it in a simulator named **Alto Demo**, created on the newest iOS runtime if missing (`DEMO_SIMULATOR=<name or UDID>` picks another). It pulls `main` every 3 seconds and rebuilds and relaunches the app, so each merge shows up by itself. It opens the Simulator app, or DeviceHub on Xcode 27 and later; if neither opens by itself, open its window by hand.

Seeded issues: the three bugs; Show pickups under today's total, Show the daily average under the chart, Add a bedtime reminder setting (Todo); Add a home screen widget, Sync screen time across devices (Backlog).

## Setup (once)

```sh
npm run demo -- setup
```

For each demo, this creates its repo (`~/Projects/personal/alto-demo`, `~/Projects/personal/alto-demo-lull`) and a private GitHub repo, tagged `demo-seed`. It also creates the Linear projects `Kettle & Comet` and `Lull` in the `DEMO` team (Alto Demo), adds a `config.json` row for each (session named after the project) and seeds the issues. Old demo rows in `DEMO`, like `Alto Demo`, are dropped. Add `coffee` or `screentime` to any command to run it for one demo only. Then:

- Linear → Settings → Integrations → GitHub: check the integration can see `alto-demo` and `alto-demo-lull`. Without it, PRs don't link to issues and auto-open review doesn't fire
- Settings tab (7): **Open PRs in** Terminal browser, **Auto-open review** on, **Browser splits** Beside agent, **Auto-fix conflicts** on (in case two agents both touch `index.html` or `style.css`), **Demo mode** on (hides every project but the demos; Stats still shows them all)
- Restart alto so it reads the new config row

`npm run demo -- teardown` cancels the demo issues and removes the config rows. The repos and the Linear projects stay.

Each setup or reset seeds 8 new issues per demo in `DEMO` and cancels the old ones. `DEMO_TEAM=<key>` uses another team.

## Before each take

```sh
npm run demo -- reset
```

This cancels leftover demo issues, so alto closes their panes. It also closes open PRs, removes worktrees and branches, force-pushes `main` back to `demo-seed` and seeds fresh issues. If the seed in `scripts/demo/<site>` changed, it's committed as the new `demo-seed` first.

- In a spare Rex tab: `npm run demo -- serve` (both demos: the site on :4321, Lull in the **Alto Demo** simulator)
- In alto's tab, split right and run `terminal-browser open http://localhost:4321`
- Lay out the main screen: the terminal (alto left, the site right) on about two-thirds, the Simulator (or DeviceHub) window on the rest. `scripts/record` captures the whole main screen, so both are in the shot
- Close stray tabs in Rex; Do Not Disturb on; hide the menu bar clock
- Font size up 2 steps so a split stays readable
- `r` in alto to refresh; check both projects' issues show under Todo

Seeded issues used on camera (Todo; Backlog issues aren't used):

| Project | Issue | Scene |
|---|---|---|
| Kettle & Comet | Fix Night Shift showing the wrong bag | 1, 4 |
| Kettle & Comet | Fix the 1kg plan showing the Duo price | 3, 5 |
| Kettle & Comet | Fix the squashed logo | 3, 5 |
| Lull | Fix times gaining an extra hour | 3, 5 |
| Lull | Fix the chart highlighting the wrong day | 3, 5 |
| Lull | Fix the app list showing least-used apps first | 3, 5 |
| Kettle & Comet | Subscribe link goes nowhere (not seeded: filed in scene 2) | 2, 5 |

The features (next roast date, price per bag, newsletter, pickups, daily average, bedtime reminder) stay in Todo as background. Add them to scene 3's marks for a bigger fan-out.

## Script (~4 min)

Each scene lists what to press, then what to say. Times are cumulative.

### 0. Open: two products, both broken (0:00-0:25)

Issues tab (1). Click the dark roast dot on the site: the wrong bag shows. In the simulator, point at Instagram's 1h 45m and the first bar in ink.

> This is alto, a command center for running Claude Code agents on Linear issues. I have two products: a coffee site and an iPhone app, and both have bugs. The dark roast shows the wrong bag, and the app adds an hour to every time and highlights the wrong day.

### 1. Press enter on a task (0:25-0:55)

`enter` on **Fix Night Shift showing the wrong bag**. The tab opens in the Kettle & Comet session, the worktree checks out and Claude starts. Let it run for 5 seconds, then `ctrl+0` back to alto.

> Enter launches an agent. alto moves the issue to In Progress, makes a git worktree on the issue's branch, and opens Claude in a new tab with the issue as its prompt.

### 2. Create a task (0:55-1:30)

Click **Subscribe** in the site's header: nothing happens. `n`, type `@Kettle` and pick **Kettle & Comet**, then: `the subscribe button in the header doesn't go anywhere`. `tab` so it shows auto-start, then `enter`. Wait for the new issue to appear and start.

> That Subscribe button is dead. n is quick capture: I write a rough note, pick the project with @, and Claude files it as a proper Linear issue with a title, description and label. Tab starts an agent on it as soon as it exists.

### 3. Mark several, launch in the background (1:30-2:10)

`x` on the three Lull bugs and on **Fix the 1kg plan showing the Duo price** and **Fix the squashed logo**: five marks across both projects. `b`: alto launches them one by one and stays in front. Then `3` for Sessions: two sessions, **Kettle & Comet** and **Lull**, seven agents, each showing what it's doing.

> x marks issues, from any project. b launches them all in the background, so I never leave alto. Sessions sort themselves by project: the site's agents in one, the app's in the other, seven agents across two codebases at once.

### 4. A finished task with its PR (2:10-2:45)

`1`, then `enter` on **Fix Night Shift showing the wrong bag** to focus its agent. When it opens the PR, Linear's review page opens in a terminal-browser split beside it, without taking focus. Scroll the diff a little.

> When an agent opens its PR, alto opens the review in Linear, right beside the agent, in a browser inside the terminal. I read the diff and tell the agent what to change, without switching apps.

If the PR isn't up yet, cut here and resume when it is.

### 5. Merge, and both products get fixed (2:45-3:30)

In the agent pane: `cmd+shift+m`, `y`. Within about 10 seconds the issue goes Done and the tab closes. `ctrl+0`: the dark roast shows Night Shift. Then merge the rest as their PRs land (cut between them), alternating projects: the simulator rebuilds and Instagram reads 45m, the logo rounds out, today's bar takes the ink, the 1kg price reads $60, the app list puts Safari first, and Subscribe scrolls to pricing.

> Cmd-shift-M merges the PR from the agent's pane. Linear marks the issue Done, and alto closes the agent and its tab by itself. Each merge shows up on its own, on the site and in the app. Seven agents, seven PRs, two products fixed.

### 6. Stats and close (3:30-4:00)

`6` for Stats, `→` to 30 days, `s` to switch the table to by-project. Then `4` for Today: everything under Done.

> Stats shows what this adds up to: issues done, PRs merged, tokens and agent time, by project. That's alto: pick issues, hand them to agents, review and merge, and let it clean up after itself.

## Short cut (~60s)

Same footage, silent, one caption per shot. Speed up the waits (agents working, PRs landing, the simulator rebuilding) 4-8×.

| Shot | Footage | Caption |
|---|---|---|
| 1 | Scene 0: the site and the app, both broken | Two products, a list of bugs |
| 2 | Scene 1: `enter` on the wrong-bag bug | Enter starts an agent on an issue |
| 3 | Scene 2: dead Subscribe → `n` | Spot a bug, file it, start it |
| 4 | Scene 3: `x` × 5, `b`, then Sessions | Seven agents, two codebases |
| 5 | Scene 4: PR review beside the agent | Review the PR beside the agent |
| 6 | Scene 5: merges, site and app get fixed (time-lapse) | Merge, and the session closes itself |
| 7 | The fixed site and app | alto |

## Recording and editing

Record each take with `scripts/record`, then run `scripts/autozoom` to zoom into each action and show the keys as badges (see [Recording videos](../README.md#recording-videos)). Keep alto's window on the main screen: `record` captures only that one.

```sh
scripts/record take1                  # ctrl+c to stop → take1.mov, take1.keys.jsonl
scripts/autozoom take1.mov --check    # one frame per action: check the zooms before rendering
scripts/autozoom take1.mov            # → take1.zoomed.mp4
```

- **Badges replace most captions.** They already show `enter`, `b` and `⌘⇧M`, so short-cut captions only need to say why (the table above)
- **Background changes don't move the camera.** With a key log, only changes right after a keypress count. Agents streaming output and the page reloading after a merge stay at full window, which is the framing you want for the page filling in
- **Mouse clicks aren't logged.** Clicking Subscribe in scene 2 won't zoom; the `n` after it will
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

Drop in this order: Stats in scene 6, then merges past the first one per project in scene 5 (show the rest fixed in the closing shot).
