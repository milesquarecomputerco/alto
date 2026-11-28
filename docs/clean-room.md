# Clean-room onboarding test

Run first-run onboarding as a new user would, on this Mac, without touching your own setup.

```sh
scripts/clean-room          # shell in the clean room (created on first run)
scripts/clean-room reset    # wipe it and start over
scripts/clean-room rm       # wipe it
```

The clean room is a throwaway HOME (`/Users/Shared/alto-clean-room-<you>`, or `$ALTO_CLEAN_ROOM`). It's outside your HOME because Claude Code reads CLAUDE.md from every parent folder: under `~`, agents it starts would load your own `~/.claude/CLAUDE.md`. Inside it `alto` is this checkout's `bin/alto`, so a branch can be tested before merging.

## What's in it

| Clean (empty) | Carried over from your account |
|---|---|
| `~/.config/alto`: no config, `.env`, prompts or agent-kit links | Keychain, so Claude Code and `gh` stay signed in |
| Linear login: its own Keychain item (`alto:<clean HOME>`) | `~/.gitconfig`, `~/.gitignore_global`, `~/.ssh`, `~/.config/gh` |
| `~/.claude`: no CLAUDE.md, skills, plugins or history | Rex itself (one server per account) |
| `~/.config/rex`, `~/.local/state/alto` | |
| `~/Projects`: only the demo repos, cloned from GitHub (`ALTO_CLEAN_ROOM_REPOS` overrides) | |

Agents alto launches get the clean HOME too (`src/launch.ts`): Rex starts panes with the account's HOME, so alto exports its own first.

## Linear

**Default: the Alto Demo team (`DEMO`) in your workspace.** It holds the demo projects, seeded by `npm run demo -- reset` ([Demo videos](demo-video.md)). At **Connect Linear**, sign in as usual, then pick only that team.

It doesn't test:
- Team suggestions for a new user: setup suggests teams from issues assigned to you, so your real teams come first
- Another workspace's statuses and settings, or a workspace that blocks personal API keys (the MCP sign-in path)

**Stricter: a separate workspace.** In Linear, open the workspace menu → **Create or join a workspace** and make a free one with a team and a few issues. At **Connect Linear**, pick it on the consent screen, or paste an API key made in it.

## A test run

1. `scripts/clean-room reset`
2. Creating the room clones `alto-demo` (Kettle & Comet) and `alto-demo-lull` (Lull) into its `~/Projects`, where setup finds them
3. `alto`: setup opens because there's no config. Go through every step
4. Launch an issue; check the agent works without agent-kit

## Gaps

- Rex keys go into the clean `~/.config/rex`, which your Rex doesn't read. Your own `alto.lua` stays loaded, so keys like `cmd+shift+x` run your own alto and config, not the clean room's.
- Rex sessions alto creates stay open after `rm`; close them in Rex.
- A separate macOS user or a VM would also isolate Rex and the Keychain, but needs a second login and its own Rex install, and can't be reset with one command.
