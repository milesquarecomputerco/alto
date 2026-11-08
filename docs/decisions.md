# Decisions

## What to build (vs. jdsimcoe's w0rk)

| w0rk feature | alto | Why |
|---|---|---|
| Issues tab (Linear) | **v1** | Linear is the source of truth; this is the core |
| Launch agent in tab/split with context handoff | **v1** | Enter = tab in the project's session; `S` = split beside alto |
| Agents tab with live status | **v1**, as a column on issues and sessions | Claude reports status to Rex natively (OSC 7501) |
| Rex navigation | **v1** (alto-only) | Sessions tree, `g` palette, `p`+digit, `ctrl+0` home |
| Repos tab | v2 | Worktrees per project, with cleanup after merge |
| Builds (Vercel) | v2 | Show the preview URL and status on issues with a PR |
| Skills picker / multi-context compose | v2 | Attach agent-kit skills or extra context to the launch prompt |
| "Today" brief | v2 | Like Dia's Thursday Brief: Linear + GitHub + Gmail. Could run on `@ai-sdk/tui` |
| Notion, v0, Codex/Cursor/fx | Skip | Not in the personal stack |

## Choices

- **Name:** alto, an anglicized Aalto. It's also a jazz nod (alto sax) and a reference to the Xerox Alto.
- **Stack:** TypeScript + Ink on Node 24 via `tsx`. The UI is React, which matches the rest of the stack.
- **`@linear/sdk`, not the Linear MCP:** the MCP is built for agents. alto uses one GraphQL query for the list and `issueUpdate` for status. Launched Claude sessions still use the MCP.
- **Rex via the CLI (`rex … --json`), not a socket client:** the CLI is stable and documented, and each call takes about 25 ms.
- **Status by polling (3s):** simple and robust. `rex events --json` can replace it later.
- **Agent opens a shell, then gets `claude …` typed in:** when Claude exits you're left at a shell in the worktree, not a closed tab.
- **Panes are labeled with the issue ID**, so alto finds agents even without its own launch record.
- **`worktrees: false`** per project (adam-portfolio): agents edit the main checkout.
