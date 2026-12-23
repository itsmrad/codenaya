import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { MAX_CHECKPOINT_FILES } from "./checkpoints";
import { MAX_PROJECT_FILES } from "./files";
import { buildPathIndex } from "../src/features/conversations/agent-steps";
import { MAX_ENV_VARS } from "../src/features/integrations/env-keys";
import type { ScanEnvVar, ScanFile, ScanFinding } from "../src/features/security/scan-project";

/** Reads for the secret scan (#300) when it runs inside a Convex function: showcase publish and share links. */

/**
 * Text read by one scan. One function must read and scan it within Convex's
 * transaction and time limits; a larger project gets a clear error.
 */
const SCAN_BYTE_BUDGET = 4 * 1024 * 1024;

/** The project's current text files, or null when it is too large to scan in one function. */
export async function projectTextFiles(ctx: QueryCtx, projectId: Id<"projects">): Promise<ScanFile[] | null> {
  const [fileRows, contentRows] = await Promise.all([
    ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(MAX_PROJECT_FILES),
    // The one paginated read Convex allows per function: it stops at the budget.
    // One row past the cap, so a project of exactly MAX_PROJECT_FILES files is done, not "too large".
    ctx.db
      .query("fileContents")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .paginate({ cursor: null, numItems: MAX_PROJECT_FILES + 1, maximumBytesRead: SCAN_BYTE_BUDGET }),
  ]);
  if (!contentRows.isDone || contentRows.page.length > MAX_PROJECT_FILES) return null;

  const contentOf = new Map(contentRows.page.map((row) => [row.fileId, row.content]));
  const pathOf = buildPathIndex(fileRows);
  return fileRows.flatMap((file) =>
    file.type === "file"
      // A file whose folder is gone is still copied, by its name (`transferableTree`).
      ? [{ path: pathOf(file._id) ?? file.name, content: contentOf.get(file._id) ?? file.content }]
      : [],
  );
}

/** The text files of a checkpoint, or null when it is too large to scan in one function. */
export async function checkpointTextFiles(
  ctx: QueryCtx,
  checkpointId: Id<"checkpoints">,
): Promise<ScanFile[] | null> {
  const rows = await ctx.db
    .query("checkpointFiles")
    .withIndex("by_checkpoint_and_path", (q) => q.eq("checkpointId", checkpointId))
    .paginate({ cursor: null, numItems: MAX_CHECKPOINT_FILES + 1, maximumBytesRead: SCAN_BYTE_BUDGET });
  if (!rows.isDone || rows.page.length > MAX_CHECKPOINT_FILES) return null;
  return rows.page.flatMap((row) =>
    row.type === "file" ? [{ path: row.path, content: row.content }] : [],
  );
}

/** The project's public env vars. Secret values are sealed and can't be read here; the routes' scans cover them. */
export async function publicEnvVars(ctx: QueryCtx, projectId: Id<"projects">): Promise<ScanEnvVar[]> {
  const rows = await ctx.db
    .query("projectEnvVars")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(MAX_ENV_VARS);
  return rows.flatMap((row) =>
    row.visibility === "public" && row.plainValue !== undefined
      ? [{ key: row.key, value: row.plainValue, visibility: "public" as const }]
      : [],
  );
}

/** The first findings as text for an error: locations and rules only, never a matched value. */
export const findingLocations = (findings: ScanFinding[]) =>
  findings
    .slice(0, 3)
    .map((f) => `${f.line === null ? f.file : `${f.file}:${f.line}`} (${f.rule})`)
    .join(", ") + (findings.length > 3 ? ", …" : "");
