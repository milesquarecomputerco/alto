Turn my quick note into Linear issues, following the workflow (and my guidelines, if any) below. Usually that's one issue; if the note asks for several, create each one.

<workflow>
{{workflow}}
</workflow>
{{guidelines}}

Projects (team / Linear project → name I use):
{{projects}}

{{focus}}

Open issues that might already cover it:
{{candidates}}

Note: {{note}}

The description opens with the 1-3 line summary the workflow describes. If the note has more than that summary covers (steps, specifics, names, links, constraints, how I want it done), add a collapsed Details section after it, in Linear's toggle syntax:

+++ Details

- …

+++

Details keeps every instruction from the note, tightened but not summarized away; it's what the agent working on the issue reads. Skip it when the summary already says everything.

Files I attached appear in the note as `[file N: name]`. Put `{{file N}}` on its own line in the issue it belongs to, after the summary and before Details. Don't mention the file otherwise.

Don't ask questions; make your best guess. Reply with a JSON array only, no prose or code fences, one element per issue. Never reply with an empty array: if no open issue above covers the note, file it, even if it's vague or sounds like it's already done. Each element is one of:
{"duplicate": "<ID of an open issue above that already covers that item>"}
{"team": "<team key>", "project": "<Linear project name or null>", "title": "…", "description": "…", "label": "Bug" | "Feature" | "Improvement" | null, "backlog": <true only if I said someday/later>, "parent": <index of an earlier element in this array if this is its sub-issue; or "<ID>" of an existing issue (named in the note or listed above) if I asked for a sub-issue of it; else null>}

A sub-issue of an existing issue goes in that issue's team (its ID prefix).
