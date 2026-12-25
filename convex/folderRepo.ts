import { ConvexError, compareValues, v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { MAX_CHECKPOINT_FILES, applyTree, assertNoRunningAgent, createCheckpoint } from "./checkpoints";
import { appError } from "./errors";
import { withContents } from "./fileContents";
import { FOLDER_REPO_GONE, MAX_PROJECT_FILES, deleteFileTree } from "./files";
import { assertPullCanWrite, treeEntryValidator } from "./githubSync";
import { validateInternalKey } from "./internalKey";
import { findFolderRepo, splitFolderRepo, withoutPrivateFiles } from "./projectTransfer";
import { getOwnedProject } from "./projects";
import { githubSyncValidator } from "./schema";
import { markEntryChanged } from "./showcaseEntry";

/**
 * A project's second repository, in one folder (ADR 0022). What keeps its files
 * apart from the project's own repository is where those are read and written:
 * `files.getTransferFiles`, `system.getCheckpointFilesWithUrls` and githubSync.ts.
 */

const STOPPED =
  "The import stopped, because the project changed or another sync started. Remove the second repository, then add it again.";

const projectFiles = (ctx: QueryCtx, projectId: Id<"projects">, limit: number) =>
  ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(limit);

/** An import writes under the same conditions as a pull. */
const assertImportCanWrite = (ctx: MutationCtx, projectId: Id<"projects">, checkpointId: Id<"checkpoints">) =>
  assertPullCanWrite(ctx, projectId, checkpointId).catch((error: unknown) => {
    throw error instanceof ConvexError ? appError("CONFLICT", STOPPED) : error;
  });

const importArgs = {
  internalKey: v.string(),
  projectId: v.id("projects"),
  // The import's checkpoint, from `githubSync.createPullCheckpoint`.
  checkpointId: v.id("checkpoints"),
};

/**
 * Starts an import: makes the folder and links it before the first file is
 * written, so none of them can go to the project's own repository. A retry
 * finds the link it made.
 */
export const link = mutation({
  args: {
    ...importArgs,
    name: v.string(),
    sync: githubSyncValidator,
    // How many files and folders will be written.
    count: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, checkpointId, name, sync, count }) => {
    validateInternalKey(internalKey);
    await assertImportCanWrite(ctx, projectId, checkpointId);
    const project = await ctx.db.get("projects", projectId);
    const linked = project?.folderRepo;
    if (linked) {
      const same = !linked.ready && linked.path === name && compareValues(linked.sync, sync) === 0;
      if (same && (await ctx.db.get("files", linked.folderId))) return null;
      throw appError("CONFLICT", "This project already has a second repository. Remove it first.");
    }
    if (project?.githubSync?.repo.toLowerCase() === sync.repo.toLowerCase()) {
      throw appError("CONFLICT", `${sync.repo} is this project's own repository. Choose another one.`);
    }
    const files = await projectFiles(ctx, projectId, MAX_CHECKPOINT_FILES);
    if (files.some((file) => !file.parentId && file.name.toLowerCase() === name.toLowerCase())) {
      throw appError("CONFLICT", `The project already has ${name}. Choose another folder name.`);
    }
    if (files.length + 1 + count > MAX_CHECKPOINT_FILES) {
      throw appError(
        "LIMIT_EXCEEDED",
        `With this repository, the project would exceed ${MAX_CHECKPOINT_FILES} files and folders.`,
      );
    }
    const now = Date.now();
    const folderId = await ctx.db.insert("files", { projectId, name, type: "folder", updatedAt: now });
    await ctx.db.patch("projects", projectId, {
      folderRepo: { folderId, path: name, sync, ready: false },
      updatedAt: now,
    });
    return null;
  },
});

/** One batch of an import. The paths are the repository's. */
export const writeFiles = mutation({
  args: { ...importArgs, entries: v.array(treeEntryValidator) },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, checkpointId, entries }) => {
    validateInternalKey(internalKey);
    await assertImportCanWrite(ctx, projectId, checkpointId);
    const linked = (await ctx.db.get("projects", projectId))?.folderRepo;
    const found = linked && findFolderRepo(await projectFiles(ctx, projectId, MAX_CHECKPOINT_FILES), linked);
    if (!linked || !found || linked.ready) throw appError("CONFLICT", STOPPED);
    await applyTree(ctx, projectId, entries.map((entry) => ({ ...entry, path: `${found.path}/${entry.path}` })));
    return null;
  },
});

/** Ends an import: every file is here, so the folder can be pushed. */
export const finish = mutation({
  args: importArgs,
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, checkpointId }) => {
    validateInternalKey(internalKey);
    await assertImportCanWrite(ctx, projectId, checkpointId);
    const linked = (await ctx.db.get("projects", projectId))?.folderRepo;
    if (!linked) throw appError("CONFLICT", STOPPED);
    await ctx.db.patch("projects", projectId, {
      folderRepo: { ...linked, ready: true },
      activePullCheckpointId: undefined,
    });
    return null;
  },
});

/** What a push of the folder sends: its files, by their path in the repository. */
export const files = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.union(
    v.null(),
    v.object({
      sync: githubSyncValidator,
      folder: v.string(),
      files: v.array(
        v.object({
          path: v.string(),
          content: v.optional(v.string()),
          storageId: v.optional(v.id("_storage")),
          storageUrl: v.union(v.string(), v.null()),
        }),
      ),
    }),
  ),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    const linked = (await ctx.db.get("projects", projectId))?.folderRepo;
    if (!linked?.ready) return null;
    const rows = await projectFiles(ctx, projectId, MAX_PROJECT_FILES + 1);
    if (rows.length > MAX_PROJECT_FILES) {
      throw appError("LIMIT_EXCEEDED", `This project has more than ${MAX_PROJECT_FILES} files and folders.`);
    }
    const split = splitFolderRepo(rows, linked);
    if (!split) throw appError("CONFLICT", FOLDER_REPO_GONE);
    const paths = new Map(split.inside.map(({ file, path }) => [file._id, path]));
    const sent = withoutPrivateFiles(split.inside.map(({ file, path }) => ({ file, path, type: file.type })))
      .filter(({ type }) => type === "file")
      .map(({ file }) => file);
    return {
      sync: linked.sync,
      folder: split.folder,
      files: await Promise.all(
        (await withContents(ctx, projectId, sent)).map(async ({ _id, content, storageId }) => ({
          path: paths.get(_id)!,
          content,
          storageId,
          storageUrl: storageId ? await ctx.storage.getUrl(storageId) : null,
        })),
      ),
    };
  },
});

/** Moves the folder's sync point after a push, unless it moved meanwhile. */
export const saveSync = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    folder: v.string(),
    sync: githubSyncValidator,
    expected: githubSyncValidator,
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, folder, sync, expected }) => {
    validateInternalKey(internalKey);
    const linked = (await ctx.db.get("projects", projectId))?.folderRepo;
    if (!linked || compareValues(linked.sync, expected) !== 0) {
      throw appError("CONFLICT", "The second repository was changed meanwhile. Try again.");
    }
    await ctx.db.patch("projects", projectId, { folderRepo: { ...linked, path: folder, sync } });
    return null;
  },
});

/**
 * Takes the second repository out: its folder goes, after a checkpoint, because
 * files left behind would go to the project's own repository with the next push.
 */
export const remove = mutation({
  args: { projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    const linked = project.folderRepo;
    if (!linked) return null;
    await assertNoRunningAgent(ctx, projectId, "removing the second repository");
    if (project.exportStatus === "exporting") {
      throw appError("CONFLICT", "A sync with GitHub is in progress. Try again once it is done.");
    }
    // Refuses a project with more files than one checkpoint holds.
    await createCheckpoint(ctx, { projectId, label: `Before removing ${linked.sync.repo}` });
    const rows = await projectFiles(ctx, projectId, MAX_CHECKPOINT_FILES);
    const found = findFolderRepo(rows, linked);
    if (found) {
      await deleteFileTree(ctx, found.file);
      await markEntryChanged(ctx, projectId);
    }
    await ctx.db.patch("projects", projectId, {
      folderRepo: undefined,
      // Checkpoints of runs not pushed yet still hold the folder, so the next push takes no older version.
      ...(project.githubSync ? { githubSync: { ...project.githubSync, picked: true } } : {}),
      updatedAt: Date.now(),
    });
    return null;
  },
});
