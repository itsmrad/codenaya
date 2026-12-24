/** Far longer than an import with its retries and the user's earlier imports before it. */
const IMPORT_MAX_MS = 3 * 60 * 60 * 1000;

/**
 * Whether the project's files are still being copied in, which happens only once,
 * right after it is created. An import whose job was lost keeps its status for
 * good, and must not hold the project's messages and bots for good.
 */
export const isImporting = (project: { importStatus?: string; _creationTime: number }) =>
  project.importStatus === "importing" && Date.now() - project._creationTime < IMPORT_MAX_MS;
