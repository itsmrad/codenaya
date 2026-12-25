/** Error code returned by the GitHub import/export routes when the signed-in
 * user has no GitHub account linked in Clerk (no OAuth token to clone/push). */
export const GITHUB_NOT_LINKED = "GITHUB_NOT_LINKED";

/** Where a GitHub push goes when the linked branch moved outside Codenaya (#343). */
export const GITHUB_SYNC_BRANCH = "codenaya-sync";

/** How many changed files are listed to pick from, and how many one push can name. */
export const MAX_PICKED_FILES = 200;

/** Error code of a pull when both GitHub and the project changed since the last sync (#343). */
export const GITHUB_SYNC_CONFLICT = "GITHUB_SYNC_CONFLICT";

/** How many of the files an import leaves out are stored by path. */
export const MAX_SKIPPED_FILES_LISTED = 50;

/** Longest skipped path stored on the project. GitHub paths are well under this. */
export const MAX_SKIPPED_FILE_PATH_LENGTH = 512;

/** Longest import-failure text stored on the project. */
export const MAX_IMPORT_ERROR_LENGTH = 500;

/** Stored when Inngest never accepted the import event. The job matches this exact text. */
export const IMPORT_DISPATCH_FAILED =
  "The import service is unavailable, so nothing was imported. Please import the repository again.";

// Only runs when neither the route nor the job confirmed the dispatch. Inngest may still have
// the event queued, and a queued import has no files, so leave it time to start.
export const IMPORT_STUCK_CHECK_MS = 60 * 60 * 1000;

/** Error code of the issues route when it has no repository to read issues from. */
export const NO_GITHUB_REPOSITORY = "no_github_repository";
