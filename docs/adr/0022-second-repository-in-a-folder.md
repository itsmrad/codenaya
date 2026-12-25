# 0022. A second repository in one folder of a project

- Status: Accepted
- Date: 2026-12-24
- Related: ADR 0018 (sync state and pull requests); the GitHub sync from #343

## Context

One app can live in several repositories, such as a site and its API. A project
is linked to at most one (`projects.githubSync`), and the sync code reads and
writes the project as a whole: a push sends every file, and a pull deletes every
file the repository doesn't have. A second repository's files would go to the
first one, and a pull of the first would delete them.

## Decision

- A project can hold **one** more repository, in one folder:
  `projects.folderRepo` keeps the folder, the repository's sync state and
  whether the import finished.
- The project's own repository never sees that folder. This is enforced in
  Convex, at the only places files pass, so no caller can forget it:

| Where | What happens to the folder |
| --- | --- |
| `files.getTransferFiles` (push, pull request, export, comparisons) | left out, unless the caller asks for it. Only publishing a site does |
| `system.getCheckpointFilesWithUrls` (older versions of the files) | left out |
| `githubSync.applyPulledFiles` (pull, branch switch) | kept; a write into it is refused |
| `githubSync.discardFileChange` | refused |

- The folder is found by its id, so it can be renamed or moved. When the id is
  gone, because an undo made the folder again, its last known path counts. When
  neither exists, sends are refused until the owner removes the link. Guessing
  could put one repository's files into the other.
- The link is saved before the first file is written, and marked ready after the
  last. An import that stops halfway can therefore neither reach the first
  repository nor be pushed back as deletions.
- The import takes every file or none: a file it had to skip would be deleted by
  the next push. Private files are the exception. A push leaves those alone.
- A push of the folder is one commit, by the same rules as any push: fast-forward
  only, to `codenaya-sync` when the branch moved, and refused when the secret
  check finds something the owner did not accept.
- With a second repository, a push of the project is one commit too. An older
  version of the files can have the folder under another name. The first push
  after its removal is one commit as well: older versions still hold the folder.
- Removing the second repository deletes the folder, after a checkpoint. Leaving
  the files would send them to the first repository with the next push.

## Alternatives considered

- **Several full sync states, one per folder.** Pull requests, checks, branches
  and automatic fixes all assume one. Each would need a choice of repository
  first.
- **Git submodules.** The first repository would then name the second, and the
  importer and the pull don't read submodules.
- **Two projects.** Works today, but the agent can't change both sides at once.

## Consequences

- Not here: pull, pull requests, checks and branches for the second repository,
  and a third repository. To get newer commits, remove it and add it again.
- The folder counts toward the 2,000 files a checkpoint can hold.
- A copy or remix of the project holds the folder as ordinary files, without the
  link.
