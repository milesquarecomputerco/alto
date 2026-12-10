Draft an AGENTS.md for {{folder}}, a folder of git repos, so agents working here know which repo does what.

Repos here:
{{repos}}

1. Read each repo's README. Look further (package.json, pyproject.toml, top-level folders) only when the README says little. Don't change the repos.
2. Write {{folder}}/AGENTS.md: one line on what the repos make up together, then a short entry per repo: what it does, its main stack, and how it connects to the others when you can tell. Mark anything you couldn't work out instead of guessing.
3. Write {{folder}}/CLAUDE.md containing only `@AGENTS.md`, so Claude Code reads it too. Leave an existing CLAUDE.md as is.
4. Show me the draft and ask what to change. This folder usually isn't a git repo, so these files aren't versioned or shared with anyone: say so.
