# 0018. Pull requests from a linked project, and what they do to the sync state

- Status: Accepted
- Date: 2026-12-23
- Related: ADR 0001 (ownership checks); the GitHub sync from #343

## Context

A push commits the agent's runs straight onto the linked branch. Owners want to
review them, and run their own CI, first. Sync state is one commit and one time
(`lastSyncedSha`, `lastSyncedAt`: "the project matched this commit then"), plus
`syncBranchSha`/`syncBranchAt` while pushes go to `codenaya-sync` because the
linked branch moved. A pull request adds changes that are sent but not on the
linked branch.

`codenaya-sync` covers part of this: it already keeps work off a moved branch.
It only exists after a divergence, and there is one per repository.

## Decision

- The push job takes an optional `pullRequest`. It builds the same commits,
  puts them on a new `codenaya-pr-*` branch and opens a pull request. It never
  writes the linked branch, merges or force-pushes.
- `githubSync.pullRequest` records the pull request, the commit we sent
  (`headSha`) and when (`headAt`). The other fields do not move while it is
  open.
- There are no webhooks. The next push, pull or new pull request asks GitHub
  what became of it:

| GitHub says | Sync state becomes | Next ordinary push |
| --- | --- | --- |
| open | unchanged | refused: it would put the reviewed changes straight on the branch |
| merged, merge commit's tree equals our `headSha`'s | `lastSyncedSha` = merge commit, `lastSyncedAt` = `headAt` | on the linked branch, newer runs only |
| merged with other changes too (branch had moved, or commits added to the pull request) | `lastSyncedSha` = `headSha`, `lastSyncedAt` = `headAt` | to `codenaya-sync`, from our commit, until a pull |
| closed, or merged into another branch | as before the pull request | sends the changes, once |

  Comparing trees, not commit ids, makes merge, squash and rebase behave alike.
- An update builds on `headSha` with the runs since `headAt`, and appends their
  facts to the description. Commits made on the branch at GitHub stop it.
- A pull while it is open compares against `headSha`. Overwriting from the
  linked branch drops the record; the pull request stays open on GitHub.
- The job runs the secret check for this path, so a caller other than the UI
  gets it too.

## Alternatives considered

- **Always use `codenaya-sync` as the pull request's branch.** One branch can't
  hold a second review after the first is squash-merged, and the existing
  "moved branch" states would mean two things.
- **Move the sync point when the pull request opens.** A closed pull request
  would then lose the changes: they would read as already pushed.
- **GitHub webhooks.** Needs an app installation; the OAuth token is enough to
  ask when it matters.

## Consequences

- The "runs not pushed yet" count can lag until the next push or pull after a
  merge or close.
- After a squash merge into a branch that had moved, `codenaya-sync` lists the
  squashed commits again until a pull. Git merges the identical changes.
- A branch whose rules require it to be up to date gets a merge commit from
  GitHub's "Update branch", which stops further updates to that pull request.
