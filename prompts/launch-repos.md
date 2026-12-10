Work on {{id}}: {{title}}
{{url}}

You're in {{worktree}}, a folder of git repos. Don't edit the repos' own checkouts. Before changing a repo, run `{{alto}} worktree <repo>`: it makes the repo's worktree for this issue, on branch {{branch}}, and prints its path. Work in that path. Each repo you change gets its own PR on that branch.

Repos here:
{{repos}}

## Description

{{description}}

## Comments

{{comments}}

{{workflow}}
