# Rex features

What Rex (Superlogical's terminal) offers for automation, and which parts alto uses. Checked against `rex 0.0.1792697926` / Rex Beta 0.1.0 (1853). Source: [CLI docs](https://www.superlogical.com/rex/docs/automate/cli), `rex api list`, and live probing.

## Object model

| Rex term | Common name | Notes |
|---|---|---|
| Session | Project / workspace | Keeps running with no client attached |
| Window | Tab | Default label is `Window <id>`; the terminal title is usually more useful |
| Block | Pane | One terminal, which is what `rex split` creates |
| Client | App / CLI connection | Owns app actions (`session.select`, `pane.split`, `client.tab.*`) |

- **IDs:** `session:<uuid>`, `window:…`, `block:…`. IDs never change and are never reused.
- **Targets:** a target can be a full ID, a label (case-insensitive), a 1-based position, or an ID suffix of at least 4 characters. An ambiguous target exits with code 3.
- **Env:** every Rex terminal has `REX_BLOCK` and `REX_SERVER`. Rex 1.0 stopped setting `REX_SESSION`; `rex whoami --json` gives the session.
- **Gotcha:** `-b <block>` resolves inside the caller's session, even for a full ID. Pass `-s <session>` with every block command.

## Commands alto uses

| Need | Command |
|---|---|
| List sessions | `rex ls --json` → `{sessions:[{session_id,label}]}` |
| Full session tree | `rex api call session.view -s S` → windows → layers → blocks |
| Create session | `rex new LABEL -c DIR --json` → `.session_id` |
| New tab | `rex window new -s S LABEL -c DIR --json` → `.window_id`, `.block_ids[0]` |
| Split | `rex split -s S -b B --split right --label L -c DIR --json` |
| Type into pane | `rex send -s S -b B TEXT` then `rex send-key -s S -b B enter` (`send` doesn't press Enter) |
| Agent status | `rex block call program_status -s S -b B` → `{records:[{state,app,msg,updated_at}]}` |
| Terminal title | `rex block call title -s S -b B` |
| Rename pane | `rex block rename -s S B LABEL` |
| Close | `rex window close -s S W`, `rex block close -s S B` |
| Switch app to session/tab | `rex do session.select --args '{"session_id":…,"window_id":…}'` (**needs Remote Control**) |
| Focus pane (server side) | `rex block focus B -s S` / API `session.focus_block` |

## Agent status (Program Status Protocol)

Programs report state with OSC 7501. **Claude Code 2.1.x sends it natively**, with no hooks or setup needed:

```json
{"state":"working","app":"claude-code","msg":"Testing session.select client action via rex do", ...}
```

The states are `idle`, `working`, `blocked`, `done`, `error`. `msg` describes the current activity. `working` and `blocked` clear when the process exits; `done` and `error` persist.

## Other features (not used yet)

- `rex events [-s S | --all] --json` streams NDJSON events: `program_status_changed`, `child_exited`, `title_changed`, `pwd_changed`, `desktop_notification`, `bell`, and window/block create/close. It could replace alto's 3s polling, which is one `rex do -e` script per read.
- `rex capture -s S -b B --trim` dumps a pane's screen and scrollback (up to 64 MiB). Could show a peek or preview of an agent pane.
- `rex wait B` blocks until the pane's program exits.
- `rex run --wait -- CMD` runs a command in a new tab and returns its exit code.
- **Lua:** `~/.config/rex/init.lua` holds key bindings (`rex.bind`) and custom actions (`rex.action`). Use `rex do -e CODE` for one-offs. After editing, run `rex config reload` (there's no file watching).
- **Agent skill:** `rex skill setup --agent claude` teaches Claude Code to drive Rex. It's installed globally plus a SessionStart hook; `--session-naming` lets agents name sessions.
- **Remote:** `rex server start --listen tailnet:…` and `rex hosts` give access to Rex on another machine over Tailscale.
- **Limits:** 64 sessions, 64 windows per session, 64 blocks per window, 1024 blocks total (configurable).

## Limitations

- App actions (`session.select`, `client.tab.*`, `pane.*`) need **Rex → Settings → General → Remote Control** turned on.
- `rex send-key` assumes a US keyboard layout.
- With more than one Rex app connected, `rex do` needs `-C <client>`. alto picks the app that owns its own pane.
- `rex run` doesn't parse its command through a shell, so pipes and `&&` need `sh -c`.
- `rex.action{keywords=…}` takes a string, not a table, despite what the docs suggest.
- Some flags in the docs (e.g. `--interactive`) aren't in the current build. Check `--help`.
