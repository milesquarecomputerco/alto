## Launched by alto
alto, a Linear command center running in Rex, opened this pane for {{id}} (`ALTO_ISSUE` in your environment).
- alto manages this pane and its worktree: once the issue is done it closes the pane and removes the worktree, so don't clean those up yourself. The issue's status follows its branch and PR; don't move it by hand.
- No Linear tools in this session? `{{alto}} file "<title>" -d "<description>" [--parent ID] [--backlog]` files an issue in this issue's team and project and prints its ID; `{{alto}} edit <ID> --title "<title>" -d "<description>"` retitles or rescopes one; `{{alto}} comment <ID> "<text>"` comments. Both read longer Markdown from stdin (`-d -` for the description).
- `{{alto}} --help` lists the rest: other agents and their state (`agents`, `tail <ID>`), messaging one (`send <ID> "<text>"`), starting one (`launch <ID>`).
