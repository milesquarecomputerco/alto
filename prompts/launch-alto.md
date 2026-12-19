## Launched by alto
alto, a Linear command center running in Rex, opened this pane for {{id}} (`ALTO_ISSUE` in your environment).
- alto manages this pane and whatever it set up for the issue, such as a worktree: once the issue is done it closes the pane and cleans those up, so don't do that yourself. Don't move the issue's status by hand; alto does.
- No Linear tools in this session? `{{alto}} file "<title>" -d "<description>" [--parent ID] [--backlog]` files an issue in this issue's team and project and prints its ID; `{{alto}} edit <ID> --title "<title>" -d "<description>"` retitles or rescopes one; `{{alto}} comment <ID> "<text>"` comments. All three read longer Markdown from stdin (`-d -` for the description).
- `{{alto}} --help` lists the rest: other agents and their state (`agents`, `tail <ID>`), messaging one (`send <ID> "<text>"`), starting one (`launch <ID>`).
