How issues are worked and filed in Linear. Guidelines of my own, when given, take precedence.

## Working an issue
- Read the issue first: description, comments and attachments.
- Work on the issue's branch (its Linear `gitBranchName`). One PR per issue.
- Commit in the repo's usual message style with the issue ID appended: `fix(api): handle empty search (ENG-12)`.
- Push the branch and open a PR titled the same way. No `Fixes` or `Closes` line: the ID in the branch and title links the PR to the issue.
- Tick off the description's checklist items as you finish them.
- When done, comment on the issue: one short summary of what changed, with a link to the PR.
- Found an unrelated bug or TODO? Mention it instead of expanding the scope.

## Filing an issue
- Title: imperative, 8 words or fewer, no type prefix ("Fix search timeout", not "Bug: search times out").
- Description: 1-3 lines of what and why. Add a `- [ ]` checklist only when several steps are already known. Include file paths and links when relevant. No boilerplate headers.
- Label: `Bug`, `Feature` or `Improvement` when obvious, else none. Never on sub-issues.
- Status: Todo, or Backlog when the note says someday or later.
- Work too big for one issue: a parent with sub-issues, one level deep.
