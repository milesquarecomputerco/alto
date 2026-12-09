# In-app feedback (SIDE-289 spike)

A key in alto (`f`) that takes a note about alto and files it as a Linear issue, with images, like `n` does. Sources: alto's code as of `88df106`. **Unverified** marks anything not run here.

## Short version

Safe for me now, as a variant of `n` that files with my own Linear credentials into a configured team/project. For everyone else, a small hosted endpoint holding a Linear key that can only create issues in a dedicated feedback team, rate-limited per IP.

## What `n` already does (and feedback reuses)

`captureIssues` (`src/capture.ts`) takes the note, and:

1. Finds dragged-in file paths (`findFiles`), uploads each to Linear (`uploadFile`: GraphQL `fileUpload`, or the MCP's `prepare_file_upload`), and swaps it for a `[file N]` marker
2. Searches open issues for duplicates, then one `claude -p` call (no tools, `captureModel`) drafts title, description, label, team/project
3. Creates the issue (`createIssue`) assigned to you, Todo, images embedded in the description

Both Linear paths (API key and `alto login`) support upload and create, so images work either way.

## Recommended: `feedback` config + a fixed-target capture

- **Config:** `feedback: { team: "SIDE", project: "Alto" }`, unset by default. No config → no key, no hint. Mine goes in my `config.json`
- **Key opens the capture modal** titled "Feedback", target locked to the feedback project (no `@` menu, no "start work" toggle). Same editor, same dragged-file uploads
- **Filing:** `captureIssues` with the target forced: after drafting, overwrite each item's `team`/`project` with the configured ones, so the model can't file elsewhere. Duplicate check stays
- **Context appended to the description** in a collapsed section: alto commit (`git rev-parse --short HEAD` in alto's dir), current tab, terminal size, agent. Cheap and useful for bugs
- **Failed filing** keeps the note, like `n`'s `failedCapture`

Why it's safe: no new credentials, no new endpoint, and the only data sent is the note and files, to the same places `n` sends them (the `claude -p` call and your Linear). The forced team/project is the one guard that matters.

### Key: `f`

**Decided:** `f` opens feedback on every tab; "sub-issues only" (`src/ui/App.tsx:1320`) moves to `F`. Keys overlay and README change with it.

## Feedback from other users: a hosted endpoint

**Decided to try.** My Linear isn't theirs, so their credentials can't file into it. A small service holds one key and files for them.

Other options considered: a browser-prefilled GitHub issue plus Linear's GitHub Issues sync (no server, but leaves the terminal), `gh issue create` (no image upload API), and a key shipped inside alto (rejected: anyone can extract it).

### Limiting the key

Linear personal API keys can be restricted to the **Create issues** permission and to **specific teams** ([docs](https://linear.app/docs/api-and-webhooks)). So:

- New team, e.g. **Alto Feedback**, with Triage on. Issues land there; good ones move to SIDE / Alto
- A personal key with only Create issues, scoped to that team. Leaked, it can only add issues to that one team. Revoke and rotate in Linear
- Issues show me as creator (it's my key). An OAuth app acting as itself would show "alto" instead, but needs more setup; not worth it yet
- **Verified (SIDE-291):** team **Alto Feedback** (`FEED`, ID `f43e28b4-42fe-47f7-89b3-89a4542497ca`), Triage on. With the Create-issues key:
  - `fileUpload` works, so images go through the same key. The signed upload URL expires in 60s and only accepts the declared size
  - `issueCreate` works, and with no `stateId` the issue lands in Triage. Issues are unassigned, creator is me
  - Reads fail (`Invalid scope: read required`), so the service can't look up the team. The team ID goes in env; no state ID needed

### Service

Two route handlers in **adam-portfolio** (Next.js on Vercel, already hosts the `/alto` landing page), under `app/api/alto/feedback/`. No new project or deploy pipeline; the key is one more env var there (`ALTO_FEEDBACK_LINEAR_KEY`, Production only, plus `ALTO_FEEDBACK_TEAM_ID`).

1. `POST /upload` `{ name, type, size }` → calls Linear `fileUpload`, returns `{ uploadUrl, headers, assetUrl }`. alto PUTs the file straight to Linear's storage, so images skip the function's request-size limit. Images only, ≤10 MB, ≤4 per note
2. `POST /issue` `{ title, description, context }` → `issueCreate` in the feedback team. Title ≤ 120 chars, description ≤ 10 KB; image links must be Linear asset URLs from step 1

Drafting stays in alto: the user's own `claude -p` (as `n` does) writes title and description, so the service makes no model calls and costs nothing per request. The service treats everything it gets as untrusted.

### Spam and abuse

The endpoint is public and alto is open source, so any shared secret in the client is public too. Limit the damage instead of trying to authenticate:

- **Rate limit per IP**: e.g. 5 issues/hour, 20 uploads/hour. A Vercel Firewall rate-limit rule on the route, or a counter in the portfolio's existing Neon database
- **Size and type caps** above, enforced server-side
- **Small blast radius**: worst case is junk in a team only I read, and junk files in Linear storage
- **Kill switch**: an env flag returns 503; alto then says feedback is off
- Add a CAPTCHA-like step only if spam shows up

### In alto

- `feedback` config set (me) → files straight into that team/project with my own credentials, as above
- Unset (everyone else) → the endpoint. The modal says where it goes ("Sends to the alto maintainer"), and a context line (alto version, tab, terminal size, agent) is shown before sending
- `feedbackUrl` config to point at another endpoint, or `false` to hide the key
- **Built (SIDE-294):** `src/feedback.ts`, default endpoint `https://www.ajwaxman.com/api/alto/feedback` (www: the apex 307s). Non-image files are refused before sending; links other than Linear assets lose their scheme so `/issue` accepts them

## Not in scope, worth an issue

- **Pasting a screenshot from the clipboard** (ctrl+v) instead of dragging a file. Terminals only paste text, so it would read the clipboard image via `osascript` and save a temp PNG (**unverified**). Would help `n` too

## Build plan

1. ~~**Me:** create the Alto Feedback team and a Create-issues key scoped to it; check whether `fileUpload` works with that key (XS)~~ Done (SIDE-291)
2. `f` → feedback, sub-issues-only → `F`; feedback modal (title, locked target, context line); `feedback` config (S)
3. `captureIssues` option to force team/project and append context (S)
4. adam-portfolio `app/api/alto/feedback/`: `/upload`, `/issue`, caps, kill switch, rate limit (M; SIDE / Personal Website)
5. alto's endpoint path when `feedback` is unset; `feedbackUrl` config (S)
