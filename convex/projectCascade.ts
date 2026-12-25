import { getConvexSize, type Value } from "convex/values";

import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { appError } from "./errors";

/**
 * Bounded, resumable deletion of everything that hangs off a project.
 *
 * Each call deletes at most one batch of rows from one table and reports
 * whether the project is fully gone. Callers loop by rescheduling themselves
 * (`ctx.scheduler.runAfter(0, ...)`) until it returns `true`, so a project of
 * any size is removed without hitting Convex transaction limits.
 *
 * Shared by account deletion (`users.purgeUserData`) and project deletion, so
 * there is exactly one definition of what "a project's data" means. A table
 * that gains a `projectId` must be added here.
 */

/** Rows deleted per call. Small enough to stay well inside one transaction. */
export const CASCADE_BATCH_SIZE = 100;

/** A row can be 1 MiB and a transaction reads 16 MiB, so a batch also stops here. */
export const CASCADE_BATCH_BYTES = 4 * 1024 * 1024;

/**
 * The next rows to delete from a range whose rows can carry large text. A fixed
 * count of those overflows the read limit, and the same rows come first on every
 * retry, so the delete never finishes. `handle` deals with a row as it is read
 * and returns the other bytes that took. `more` means rows may remain.
 */
export async function readBatch<Row extends Value>(
  range: AsyncIterable<Row>,
  handle?: (row: Row) => Promise<number>,
) {
  const rows: Row[] = [];
  let bytes = 0;
  for await (const row of range) {
    rows.push(row);
    bytes += getConvexSize(row) + ((await handle?.(row)) ?? 0);
    if (rows.length === CASCADE_BATCH_SIZE || bytes >= CASCADE_BATCH_BYTES) {
      return { rows, more: true };
    }
  }
  return { rows, more: false };
}

/** Deletes the given rows; returns `true` if there were any. */
export async function deleteRows<T extends TableNames>(
  ctx: MutationCtx,
  table: T,
  rows: Doc<T>[],
): Promise<boolean> {
  for (const row of rows) {
    await ctx.db.delete(table, row._id);
  }
  return rows.length > 0;
}

/** Deletes a storage blob if it still exists; deleting a missing one throws. */
export async function deleteStorageIfPresent(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
) {
  if (await ctx.db.system.get(storageId)) {
    await ctx.storage.delete(storageId);
  }
}

/**
 * Whether any row still points at the blob. A field that holds a storage id must
 * be looked up here, or `maintenance.pruneUnusedUploads` deletes its blobs
 * (`schema.test.ts` lists them). `images` on messages and queued messages needs
 * no lookup: each id also has a `chatImages` row, which goes after them.
 */
async function isStorageReferenced(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
): Promise<boolean> {
  const refs = await Promise.all([
    ctx.db
      .query("files")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first(),
    ctx.db
      .query("checkpointFiles")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first(),
    ctx.db
      .query("chatImages")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first(),
    ctx.db
      .query("showcaseProjects")
      .withIndex("by_previewImageId", (q) => q.eq("previewImageId", storageId))
      .first(),
    ctx.db
      .query("checkpoints")
      .withIndex("by_picture_storageId", (q) => q.eq("picture.storageId", storageId))
      .first(),
    ctx.db
      .query("projectPictures")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first(),
    ctx.db
      .query("feedbackReports")
      .withIndex("by_pictureId", (q) => q.eq("pictureId", storageId))
      .first(),
    ctx.db
      .query("pinnedPages")
      .withIndex("by_pictureId", (q) => q.eq("pictureId", storageId))
      .first(),
  ]);
  return refs.some((ref) => ref !== null);
}

/**
 * The metadata of an uploaded blob that no row references yet. A storage id
 * from a client or a job proves nothing about who uploaded it, so a blob that
 * already belongs to something (another project's file, a showcase preview, a
 * chat image) is refused instead of being claimed or deleted (#211). Missing
 * and referenced blobs get the same error, so ids can't be probed.
 */
export async function getUnclaimedStorage(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
) {
  const file = await ctx.db.system.get("_storage", storageId);
  if (!file || (await isStorageReferenced(ctx, storageId))) {
    throw appError("NOT_FOUND", "Upload not found");
  }
  return file;
}

/**
 * Deletes a blob once nothing references it. Blobs can be shared: copied
 * projects point at the source's blobs until `projectCopy.copyBlobs` gives
 * them their own, and checkpoints keep the blobs of files they can restore.
 * Call it after deleting or repointing the row that held the blob.
 */
export async function releaseStorageIfUnreferenced(
  ctx: MutationCtx,
  storageId: Id<"_storage">,
) {
  if (!(await isStorageReferenced(ctx, storageId))) {
    await deleteStorageIfPresent(ctx, storageId);
  }
}

/** Unpublishes a project that is being deleted (status "removed", like `showcase.unpublish`): its batches can take a while. */
export async function hideShowcaseEntries(ctx: MutationCtx, projectId: Id<"projects">) {
  for (const status of ["published", "unlisted"] as const) {
    const entry = await ctx.db
      .query("showcaseProjects")
      .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId).eq("status", status))
      .first();
    if (entry) await ctx.db.patch("showcaseProjects", entry._id, { status: "removed", updatedAt: Date.now() });
  }
}

/**
 * One batch of a showcase entry's teardown: votes, views, imports, events, comments, then the entry
 * and its preview image. Returns `true` once the entry is gone.
 */
export async function deleteShowcaseBatch(
  ctx: MutationCtx,
  showcase: Doc<"showcaseProjects">,
): Promise<boolean> {
  const votes = await ctx.db
    .query("showcaseVotes")
    .withIndex("by_showcaseProjectId", (q) =>
      q.eq("showcaseProjectId", showcase._id),
    )
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseVotes", votes)) return false;

  const views = await ctx.db
    .query("showcaseViews")
    .withIndex("by_showcaseProjectId", (q) =>
      q.eq("showcaseProjectId", showcase._id),
    )
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseViews", views)) return false;

  const imports = await ctx.db
    .query("showcaseImports")
    .withIndex("by_showcaseProjectId", (q) =>
      q.eq("showcaseProjectId", showcase._id),
    )
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseImports", imports)) return false;

  const events = await ctx.db
    .query("showcaseEvents")
    .withIndex("by_showcaseProjectId", (q) => q.eq("showcaseProjectId", showcase._id))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseEvents", events)) return false;

  const comments = await ctx.db
    .query("showcaseComments")
    .withIndex("by_showcaseProjectId", (q) => q.eq("showcaseProjectId", showcase._id))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseComments", comments)) return false;

  await ctx.db.delete("showcaseProjects", showcase._id);
  if (showcase.previewImageId) {
    await releaseStorageIfUnreferenced(ctx, showcase.previewImageId);
  }
  return true;
}

/** Releases each distinct blob of a batch of just-deleted rows. */
export async function releaseBlobs(
  ctx: MutationCtx,
  storageIds: (Id<"_storage"> | undefined)[],
) {
  for (const storageId of new Set(storageIds)) {
    if (storageId) await releaseStorageIfUnreferenced(ctx, storageId);
  }
}

/**
 * One batch of a project's teardown, children first so an interrupted run
 * never leaves rows pointing at a deleted project. Returns `true` once the
 * project row itself has been deleted.
 */
export async function deleteProjectBatch(
  ctx: MutationCtx,
  projectId: Id<"projects">,
): Promise<boolean> {
  const project = await ctx.db.get("projects", projectId);
  if (project?.publicPreview && project.publicPreview.until > Date.now()) return false;
  const { rows: contents } = await readBatch(ctx.db
    .query("fileContents")
    .withIndex("by_project", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "fileContents", contents)) return false;

  const { rows: files } = await readBatch(ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "files", files)) {
    await releaseBlobs(ctx, files.map((file) => file.storageId));
    return false;
  }

  const { rows: checkpointFiles } = await readBatch(ctx.db
    .query("checkpointFiles")
    .withIndex("by_project", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "checkpointFiles", checkpointFiles)) {
    await releaseBlobs(ctx, checkpointFiles.map((row) => row.storageId));
    return false;
  }

  const checkpoints = await ctx.db
    .query("checkpoints")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "checkpoints", checkpoints)) {
    await releaseBlobs(ctx, checkpoints.map(({ picture }) => picture?.storageId));
    return false;
  }

  const pictures = await ctx.db
    .query("projectPictures")
    .withIndex("by_projectId_and_key", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "projectPictures", pictures)) {
    await releaseBlobs(ctx, pictures.map((picture) => picture.storageId));
    return false;
  }

  const { rows: agentTasks } = await readBatch(ctx.db
    .query("agentTasks")
    .withIndex("by_project", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "agentTasks", agentTasks)) return false;

  const runReports = await ctx.db
    .query("runReports")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "runReports", runReports)) return false;

  const botRuns = await ctx.db
    .query("botRuns")
    .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "botRuns", botRuns)) return false;

  const pipelineRuns = await ctx.db
    .query("botPipelineRuns")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "botPipelineRuns", pipelineRuns)) return false;

  const pipelines = await ctx.db
    .query("botPipelines")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "botPipelines", pipelines)) return false;

  const chatWaits = await ctx.db
    .query("chatWaits")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "chatWaits", chatWaits)) return false;

  const { rows: botEvents } = await readBatch(ctx.db
    .query("botEvents")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "botEvents", botEvents)) return false;

  const botHooks = await ctx.db
    .query("botHooks")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "botHooks", botHooks)) return false;

  const bots = await ctx.db
    .query("bots")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "bots", bots)) return false;

  const { rows: queued } = await readBatch(ctx.db
    .query("queuedMessages")
    .withIndex("by_projectId_and_paused_and_position", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "queuedMessages", queued)) return false;

  const { rows: messages } = await readBatch(ctx.db
    .query("messages")
    .withIndex("by_project_status", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "messages", messages)) return false;

  const sketches = await ctx.db
    .query("sketches")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "sketches", sketches)) return false;

  // After the messages, whose runs read their goal.
  const goals = await ctx.db
    .query("chatGoals")
    .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "chatGoals", goals)) return false;

  // After the messages: a run still going adds a row only while its message exists.
  const { rows: questions } = await readBatch(ctx.db
    .query("runQuestions")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "runQuestions", questions)) return false;

  const { rows: liveRuns } = await readBatch(ctx.db
    .query("runLive")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "runLive", liveRuns)) return false;

  const { rows: liveTexts } = await readBatch(ctx.db
    .query("runText")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId)));
  if (await deleteRows(ctx, "runText", liveTexts)) return false;

  const openCalls = await ctx.db
    .query("openModelCalls")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "openModelCalls", openCalls)) return false;

  const chatImages = await ctx.db
    .query("chatImages")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "chatImages", chatImages)) {
    await releaseBlobs(ctx, chatImages.map((image) => image.storageId));
    return false;
  }

  const pinnedPages = await ctx.db
    .query("pinnedPages")
    .withIndex("by_projectId_and_path", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "pinnedPages", pinnedPages)) {
    await releaseBlobs(ctx, pinnedPages.map((pin) => pin.pictureId));
    return false;
  }

  const conversations = await ctx.db
    .query("conversations")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "conversations", conversations)) return false;

  const envVars = await ctx.db
    .query("projectEnvVars")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "projectEnvVars", envVars)) return false;

  const links = await ctx.db
    .query("projectConnections")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "projectConnections", links)) return false;

  // The published site itself stays in the owner's own hosting account.
  const hostedSites = await ctx.db
    .query("hostedSites")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "hostedSites", hostedSites)) return false;

  const approvals = await ctx.db
    .query("mcpApprovals")
    .withIndex("by_project_and_status", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "mcpApprovals", approvals)) return false;

  const auditEntries = await ctx.db
    .query("mcpToolAuditLog")
    .withIndex("by_project_and_createdAt", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "mcpToolAuditLog", auditEntries)) return false;

  const skillSettings = await ctx.db
    .query("projectSkillSettings")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "projectSkillSettings", skillSettings)) return false;

  const projectSkills = await ctx.db
    .query("skills")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "skills", projectSkills)) return false;

  // The owner's Slack account stays connected; its requests are refused until they pick another project.
  const chatAppLinks = await ctx.db
    .query("chatAppLinks")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(CASCADE_BATCH_SIZE);
  for (const { _id } of chatAppLinks) await ctx.db.patch("chatAppLinks", _id, { projectId: undefined });
  if (chatAppLinks.length > 0) return false;

  const showcase = await ctx.db
    .query("showcaseProjects")
    .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId))
    .first();
  if (showcase) {
    await deleteShowcaseBatch(ctx, showcase);
    return false;
  }

  await ctx.db.delete("projects", projectId);
  return true;
}
