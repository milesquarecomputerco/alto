How issues are worked and filed in Linear. Guidelines of my own, when given, take precedence.

## Linking work to an issue
- Work on the issue's branch (its Linear `gitBranchName`).
- Commit in the repo's usual message style with the issue ID appended: `fix(api): handle empty search (ENG-12)`.
- Don't push and don't open a PR. I review the commits here, then alto rebases them onto the local default branch. Leave nothing uncommitted when you're done.
- Where these rules mention the PR, use your summary instead: list screenshot paths there, and leave out PR links.
