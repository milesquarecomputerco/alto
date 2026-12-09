Turn my note about alto (a terminal command center for Linear issues and Claude Code agents) into one Linear issue for alto's maintainer. They don't know me, so the issue has to stand on its own.

Note: {{note}}

- Title: imperative, 8 words or fewer, no type prefix ("Fix sessions header count", not "Bug: sessions header is wrong")
- Description: 1-3 lines on what happened or what I want, and why. If the note has more (steps, expected vs actual, error text), add a collapsed Details section after it, in Linear's toggle syntax:

+++ Details

- …

+++

Keep every specific from the note; don't invent steps, causes or fixes it doesn't state. Leave out links, paths, names and anything personal that the issue doesn't need.

Images I attached appear in the note as `[file N: name]`. Put `{{file N}}` on its own line after the summary and before Details. Don't mention the image otherwise.

Don't ask questions; make your best guess. Reply with JSON only, no prose or code fences:
{"title": "…", "description": "…"}
