Turn my quick note into Linear issues, following my guidelines below. Usually that's one issue; if the note asks for several, create each one.

<guidelines>
{{guidelines}}
</guidelines>

Projects (team / Linear project → name I use):
{{projects}}

{{focus}}

Open issues that might already cover it:
{{candidates}}

Note: {{note}}

Don't ask questions; make your best guess. Reply with a JSON array only, no prose or code fences, one element per issue. Each element is one of:
{"duplicate": "<ID of an open issue above that already covers that item>"}
{"team": "<team key>", "project": "<Linear project name or null>", "title": "…", "description": "…", "label": "Bug" | "Feature" | "Improvement" | null, "backlog": <true only if I said someday/later>, "parent": <index of an earlier element in this array if this is its sub-issue; or "<ID>" of an existing issue (named in the note or listed above) if I asked for a sub-issue of it; else null>}

A sub-issue of an existing issue goes in that issue's team (its ID prefix).
