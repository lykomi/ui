# Reviewed merges to main

Check the live repository rules before merging. The additive policy in
[main-queue.json](../.github/main-queue.json) has no bypass actors. Keep all
other rules in place. After independent review, required approvals and a
green PR, enqueue the reviewed head with
`gh pr merge NUMBER --match-head-commit SHA` when the queue is active.
Do not use the admin option. A new head requires new review.

GitHub tests one synthetic merge at a time. If the queue removes a PR,
inspect the failed merge group before retrying. For missing checks verify
the trigger and exact check names on main. If a configuration error stalls
all PRs, pause submissions and have a repository administrator disable only
the new queue policy while correcting it. Never merge around a failed check.

Existing quality, runtime skills, Neo4j and dependency gates also run on
the queued revision. CI restores only a matching pnpm store, always installs
with a frozen lockfile and builds the current tree. Check cache hits in the
job summary. Only the main quality job seeds the shared store.
