# Contributing

alto is a personal tool, built for one person's workflow and shared as is. It's maintained on a best-effort basis.

## Forks welcome

Fork it, adapt it to your setup, rip parts out, try ideas. You don't need to send anything back. Much of alto is meant to be changed without forking: prompts (`~/.config/alto/prompts/`), `agentCommand`, per-project `setup`/`teardown` and `briefCommands` (see [Customizing](README.md#customizing)).

## Supported stack

The default stack is the supported one: macOS, Rex, Claude Code, Linear, git and `gh`. Other agents (Codex, Pi, OpenCode), `linctl` and anything else outside that list are experimental. They may break or be removed, and there's no commitment to maintain every integration.

## Issues

Bug reports and feature ideas are welcome. Use the issue templates. For a bug, include `alto doctor` output.

## Pull requests

Open an issue to discuss a change before writing a PR. Unrequested PRs may be closed, even good ones, if they don't fit where alto is going. Small fixes (typos, broken links) are fine without one.

Before opening a PR:

```sh
npm install
npm run typecheck
```

After changing the `Config` type, run `npm run schema`.

## Telemetry

alto sends one anonymous launch event a day. See [Telemetry](README.md#telemetry) for every field and how to turn it off, and [What alto reads and sends](README.md#what-alto-reads-and-sends) for everything else.

## Security

See [SECURITY.md](SECURITY.md).
