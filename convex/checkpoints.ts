import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";
import { ConvexError, getConvexSize, v } from "convex/values";

import { FILE_WRITE_TOOLS, runWrittenPaths } from "../src/features/conversations/agent-steps";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { folderRepoPath, withoutPrivateFiles } from "./projectTransfer";
import { validateInternalKey } from "./internalKey";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { projectChanges, validateComparisonPath } from "./checkpointComparison";
import {
  insertFileContent,
  readFileContent,
  withContents,
  writeFileContent,
} from "./fileContents";
import { readRun } from "./messageSteps";
import { deleteFileTree, findSibling, getOwnedFile, MAX_PROJECT_FILES } from "./files";
import { deleteRows, readBatch, releaseBlobs, releaseStorageIfUnreferenced } from "./projectCascade";
import { currentCover, restoreCover } from "./projectPictures";
import { getOwnedProject } from "./projects";
import { markEntryChanged } from "./showcaseEntry";

/**
 * Checkpoints (#43): the project's files as they were just before an agent
 * run, so the run can be undone from the chat.
 *
 * A checkpoint is one `checkpoints` row plus one `checkpointFiles` row per
 * file or folder, keyed by path. Text is copied; binary files keep pointing at
 * their storage blob, which is why a deleted file only frees its blob once no
 * checkpoint references it (`releaseStorageIfUnreferenced`).
 */

/** Checkpoints kept per project; older ones are pruned as new ones are taken. */
export const MAX_CHECKPOINTS_PER_PROJECT = 20;
/** Kept on top of those from before bots' runs: what runs unwatched must not push out the owner's own. */
export const MAX_BOT_CHECKPOINTS_PER_PROJECT = 5;

/** Longest stored label (the prompt that started the run). */
const MAX_LABEL_LENGTH = 140;

/**
 * Largest project snapshotted, so a snapshot fits in one transaction (#212).
 * No snapshot holds more rows than this.
 */
export const MAX_CHECKPOINT_FILES = 2000;

/** Each file of a project with its slash-separated path from the root. */
export function withPaths(files: Doc<"files">[]) {
  const byId = new Map(files.map((file) => [file._id, file]));
  const paths = new Map<Id<"files">, string | undefined>();
  const pathOf = (file: Doc<"files">): string | undefined => {
    if (paths.has(file._id)) return paths.get(file._id);
    const parent = file.parentId ? byId.get(file.parentId) : undefined;
    const parentPath = parent && pathOf(parent);
    // Removing a folder logically deletes its subtree before scheduled cleanup.
    const path = file.parentId
      ? parentPath === undefined ? undefined : `${parentPath}/${file.name}`
      : file.name;
    paths.set(file._id, path);
    return path;
  };
  return files.flatMap((file) => {
    const path = pathOf(file);
    return path === undefined ? [] : [{ file, path }];
  });
}

/** All of a project's files; refuses a project too big to snapshot whole. */
async function projectFiles(ctx: MutationCtx, projectId: Id<"projects">) {
  const files = await ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(MAX_CHECKPOINT_FILES + 1);
  if (files.length > MAX_CHECKPOINT_FILES) {
    throw appError(
      "LIMIT_EXCEEDED",
      `Projects with more than ${MAX_CHECKPOINT_FILES} files have no checkpoints`,
    );
  }
  return files;
}

/** `projectFiles` with each one's text. A caller that needs it twice in a transaction passes it on: the text can fill the read limit. */
async function projectTree(ctx: MutationCtx, projectId: Id<"projects">) {
  const files = await projectFiles(ctx, projectId);
  const text = new Map(
    (await withContents(ctx, projectId, files)).map((file) => [file._id, file.content]),
  );
  return { files, text };
}

const checkpointRows = (ctx: QueryCtx, checkpointId: Id<"checkpoints">) =>
  ctx.db
    .query("checkpointFiles")
    .withIndex("by_checkpoint_and_path", (q) => q.eq("checkpointId", checkpointId));

/**
 * Deletes a checkpoint. Its row goes now, so nothing can open, restore or remix
 * it from here on; its files follow in batches, because a snapshot can hold as
 * much text as the one the caller just took, and both don't fit in one transaction.
 */
export async function deleteCheckpoint(
  ctx: MutationCtx,
  checkpoint: Doc<"checkpoints">,
) {
  await ctx.db.delete("checkpoints", checkpoint._id);
  if (checkpoint.picture) await releaseStorageIfUnreferenced(ctx, checkpoint.picture.storageId);
  await ctx.scheduler.runAfter(0, internal.checkpoints.deleteCheckpointFiles, {
    checkpointId: checkpoint._id,
  });
}

/**
 * One bounded batch of a deleted checkpoint's files, and any blob that only
 * they kept alive; reschedules itself until done. A checkpoint that still
 * exists may be in use and is left alone.
 */
export const deleteCheckpointFiles = internalMutation({
  args: { checkpointId: v.id("checkpoints") },
  returns: v.null(),
  handler: async (ctx, { checkpointId }) => {
    if (await ctx.db.get("checkpoints", checkpointId)) return null;
    const { rows, more } = await readBatch(checkpointRows(ctx, checkpointId));
    await deleteRows(ctx, "checkpointFiles", rows);
    await releaseBlobs(ctx, rows.map((row) => row.storageId));
    if (more) {
      await ctx.scheduler.runAfter(0, internal.checkpoints.deleteCheckpointFiles, { checkpointId });
    }
    return null;
  },
});

/**
 * Snapshots the project's files before the run that writes `messageId`, or
 * without one, before a GitHub pull (#343), a restore or a manual delete
 * (#259). Idempotent per message, so a replayed run step doesn't snapshot its
 * own edits. Keeps the newest MAX_CHECKPOINTS_PER_PROJECT and, apart from
 * them, MAX_BOT_CHECKPOINTS_PER_PROJECT of bots' runs, never pruning `keep`.
 */
export async function createCheckpoint(
  ctx: MutationCtx,
  args: {
    projectId: Id<"projects">;
    messageId?: Id<"messages">;
    label: string;
    /** A checkpoint the caller still needs, e.g. the one being restored. */
    keep?: Id<"checkpoints">;
    byBot?: boolean;
  },
  current?: Awaited<ReturnType<typeof projectTree>>,
) {
  const existing =
    args.messageId &&
    (await ctx.db
      .query("checkpoints")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .first());
  if (existing) return existing._id;

  const { files: rows, text } = current ?? (await projectTree(ctx, args.projectId));
  const files = withPaths(rows);
  const project = await ctx.db.get("projects", args.projectId);
  // Counted on the project, so the number of a deleted checkpoint is never used again.
  const version = (project?.lastVersion ?? 0) + 1;
  await ctx.db.patch("projects", args.projectId, { lastVersion: version });
  const second = project?.folderRepo;
  const picture = await currentCover(ctx, args.projectId);
  const checkpointId = await ctx.db.insert("checkpoints", {
    projectId: args.projectId,
    messageId: args.messageId,
    version,
    label: args.label.trim().slice(0, MAX_LABEL_LENGTH),
    fileCount: files.filter(({ file }) => file.type === "file").length,
    ...(args.byBot ? { byBot: true as const } : {}),
    ...(picture && { picture }),
    ...(second && { folderRepo: { path: folderRepoPath(rows, second), repo: second.sync.repo } }),
  });
  for (const { file, path } of files) {
    await ctx.db.insert("checkpointFiles", {
      checkpointId,
      projectId: args.projectId,
      path,
      type: file.type,
      content: text.get(file._id),
      storageId: file.storageId,
      locked: file.locked,
    });
  }

  const stale = await ctx.db
    .query("checkpoints")
    .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
    .order("desc")
    // Every snapshot prunes, so at most one is over its cap, two when the
    // previous snapshot kept a checkpoint past it.
    .take(MAX_CHECKPOINTS_PER_PROJECT + MAX_BOT_CHECKPOINTS_PER_PROJECT + 2);
  for (const checkpoint of [
    ...stale.filter(({ byBot }) => !byBot).slice(MAX_CHECKPOINTS_PER_PROJECT),
    ...stale.filter(({ byBot }) => byBot).slice(MAX_BOT_CHECKPOINTS_PER_PROJECT),
  ]) {
    if (checkpoint._id !== args.keep && checkpoint._id !== project?.shareCheckpointId) await deleteCheckpoint(ctx, checkpoint);
  }

  return checkpointId;
}

/** A checkpoint before a manual delete or replace, or null when the project is too big for one. */
export async function createUndoCheckpoint(ctx: MutationCtx, args: { projectId: Id<"projects">; label: string }) {
  try {
    return await createCheckpoint(ctx, args);
  } catch (error) {
    // Too many files or too much text; thrown before anything is written.
    if (error instanceof ConvexError && error.data?.code === "LIMIT_EXCEEDED") return null;
    throw error;
  }
}

/** A file or folder to write, by its path from the project root. */
export type TreeEntry = Pick<Doc<"checkpointFiles">, "path" | "type" | "content" | "storageId" | "locked">;

/** Whether two blobs hold the same bytes; a pull re-uploads unchanged binaries (#343). */
async function sameBlob(ctx: MutationCtx, a?: Id<"_storage">, b?: Id<"_storage">) {
  if (!a || !b) return false;
  const [x, y] = await Promise.all([ctx.db.system.get("_storage", a), ctx.db.system.get("_storage", b)]);
  return Boolean(x && y && x.sha256 === y.sha256);
}

/**
 * Writes `entries` over the project's files in one transaction: changed ones
 * are rewritten, missing ones created. A path in `keep` (default: every
 * current one) survives only as the type it has there, and a deleted folder
 * takes its contents with it, so passing the whole tree as `keep` makes the
 * project match it exactly. Files that already match keep their ids, so open
 * editor tabs stay valid.
 */
export async function applyTree(
  ctx: MutationCtx,
  projectId: Id<"projects">,
  entries: TreeEntry[],
  keep?: Map<string, TreeEntry["type"]>,
  current?: Awaited<ReturnType<typeof projectTree>>,
) {
  const { files, text } = current ?? (await projectTree(ctx, projectId));
  const live = withPaths(files);
  const types = new Map(keep ?? live.map(({ file, path }) => [path, file.type]));
  for (const entry of entries) types.set(entry.path, entry.type);
  const removed = live
    .filter(({ file, path }) => types.get(path) !== file.type)
    .map(({ path }) => path);

  let changed = false;
  const kept = new Map<string, Doc<"files">>();
  const paths = new Map(live.map(({ file, path }) => [file._id, path]));
  for (const file of files) {
    const path = paths.get(file._id);
    if (path !== undefined && !isUnder(path, removed)) {
      kept.set(path, file);
      continue;
    }
    // Reconcile orphaned delete batches too; recreated parents get fresh ids,
    // so queued cleanup of the old subtree cannot touch the restored tree.
    changed = true;
    await writeFileContent(ctx, file, undefined);
    await ctx.db.delete("files", file._id);
    if (file.storageId) await releaseStorageIfUnreferenced(ctx, file.storageId);
  }

  // Parents before children, so every parent id is known when it is needed.
  const depth = (path: string) => path.split("/").length;
  const ids = new Map([...kept].map(([path, file]) => [path, file._id]));
  const now = Date.now();
  for (const row of [...entries].sort((a, b) => depth(a.path) - depth(b.path))) {
    const existing = kept.get(row.path);
    if (existing) {
      if (text.get(existing._id) !== row.content) {
        changed = true;
        await writeFileContent(ctx, existing, row.content);
      }
      if (existing.storageId !== row.storageId) {
        if (await sameBlob(ctx, existing.storageId, row.storageId)) {
          await releaseStorageIfUnreferenced(ctx, row.storageId!);
        } else {
          changed = true;
          await ctx.db.patch("files", existing._id, { storageId: row.storageId, updatedAt: now });
          if (existing.storageId) await releaseStorageIfUnreferenced(ctx, existing.storageId);
        }
      }
      continue;
    }
    changed = true;
    const slash = row.path.lastIndexOf("/");
    const fileId = await ctx.db.insert("files", {
      projectId,
      parentId: slash === -1 ? undefined : ids.get(row.path.slice(0, slash)),
      name: row.path.slice(slash + 1),
      type: row.type,
      storageId: row.storageId,
      locked: row.locked,
      updatedAt: now,
    });
    if (row.content !== undefined) {
      await insertFileContent(ctx, fileId, projectId, row.content);
    }
    ids.set(row.path, fileId);
  }

  await ctx.db.patch("projects", projectId, { updatedAt: now });
  if (changed) await markEntryChanged(ctx, projectId);
}

/** Makes the project's files match the checkpoint in one transaction. */
async function restoreCheckpoint(
  ctx: MutationCtx,
  checkpoint: Doc<"checkpoints">,
  current: Awaited<ReturnType<typeof projectTree>>,
) {
  // A pre-#212 snapshot can be over the cap. Restoring part of it would delete
  // every file outside that part, so refuse it whole.
  const rows = await checkpointRows(ctx, checkpoint._id).take(MAX_CHECKPOINT_FILES + 1);
  if (rows.length > MAX_CHECKPOINT_FILES) {
    throw appError("LIMIT_EXCEEDED", "This checkpoint is too large to restore");
  }
  await applyTree(ctx, checkpoint.projectId, rows, new Map(rows.map((row) => [row.path, row.type])), current);
  await restoreCover(ctx, checkpoint.projectId, checkpoint.picture);
}

/** Tools that may have changed files, whatever their step says: a stopped write can have saved some. */
const CHANGING_TOOLS: ReadonlySet<string> = new Set([...FILE_WRITE_TOOLS, "scaffoldViteApp", "scaffoldExpoApp", "delegateTasks"]);

/**
 * After a restore of `restored`: the runs whose changes it took back end as
 * "undone", and those it brought back get the ending they had. What it replaces
 * is kept on `undoId`, the snapshot from before it, for when that is restored.
 */
async function markUndoneRuns(ctx: MutationCtx, restored: Doc<"checkpoints">, undoId: Id<"checkpoints">) {
  const since = await ctx.db
    .query("checkpoints")
    .withIndex("by_project", (q) => q.eq("projectId", restored.projectId).gte("_creationTime", restored._creationTime))
    .order("desc")
    .take(MAX_CHECKPOINTS_PER_PROJECT + MAX_BOT_CHECKPOINTS_PER_PROJECT + 2);
  const endings = new Map<Id<"messages">, Doc<"messages">["ending"]>();
  // Newest first, so every restore since then is taken back, down to the endings of that moment.
  for (const { messageId, ending } of since.flatMap(({ replacedEndings = [] }) => replacedEndings)) endings.set(messageId, ending);
  for (const { messageId } of since) if (messageId) endings.set(messageId, "undone");

  const replacedEndings: NonNullable<Doc<"checkpoints">["replacedEndings"]> = [];
  for (const [messageId, ending] of endings) {
    const message = await ctx.db.get("messages", messageId);
    if (!message || message.ending === ending) continue;
    // A run that only answered has nothing to undo.
    if (ending === "undone" && !message.steps?.some(({ tool }) => tool && CHANGING_TOOLS.has(tool))) continue;
    replacedEndings.push({ messageId, ending: message.ending });
    await ctx.db.patch("messages", messageId, { ending });
  }
  if (replacedEndings.length > 0) await ctx.db.patch("checkpoints", undoId, { replacedEndings });
}

/** Restores a checkpoint after a snapshot of the current files, whose id it returns: restoring that undoes it (#259). */
export async function restoreWithUndo(ctx: MutationCtx, checkpoint: Doc<"checkpoints">, label = "Before restore") {
  const current = await projectTree(ctx, checkpoint.projectId);
  const undoCheckpointId = await createCheckpoint(ctx, { projectId: checkpoint.projectId, label, keep: checkpoint._id }, current);
  await restoreCheckpoint(ctx, checkpoint, current);
  await markUndoneRuns(ctx, checkpoint, undoCheckpointId);
  return undoCheckpointId;
}

/** Refuse large snapshots whole, leaving room for configuration reads and writes. */
const MAX_FORK_BYTES = 4 * 1024 * 1024;

/** Cross-project copies never carry secret files or runtime artifacts; local restore keeps both. */
export async function copyCheckpointFiles(
  ctx: MutationCtx,
  checkpointId: Id<"checkpoints">,
  targetId: Id<"projects">,
) {
  const rows: Doc<"checkpointFiles">[] = [];
  let bytes = 0;
  for await (const row of checkpointRows(ctx, checkpointId)) {
    bytes += new TextEncoder().encode(JSON.stringify(row)).byteLength;
    if (rows.length === MAX_CHECKPOINT_FILES || bytes > MAX_FORK_BYTES) {
      throw appError("LIMIT_EXCEEDED", "This checkpoint is too large to fork");
    }
    rows.push(row);
  }
  await applyTree(ctx, targetId, withoutPrivateFiles(rows));
  const files = await ctx.db.query("files")
    .withIndex("by_project", (q) => q.eq("projectId", targetId))
    .take(MAX_CHECKPOINT_FILES);
  const fileIds = files.filter((file) => file.storageId).map((file) => file._id);
  if (fileIds.length > 0) {
    await ctx.scheduler.runAfter(0, internal.projectCopy.copyBlobs, { fileIds });
  }
}

/** Newest first. Bounded by the retention caps. */
const newestCheckpoints = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("checkpoints")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .order("desc")
    .take(MAX_CHECKPOINTS_PER_PROJECT + MAX_BOT_CHECKPOINTS_PER_PROJECT);

/** The project's checkpoints, newest first. */
export const list = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const checkpoints = await newestCheckpoints(ctx, args.projectId);
    return checkpoints.map(({ _id, _creationTime, messageId, label, fileCount, version }) => ({
      _id,
      _creationTime,
      messageId,
      label,
      fileCount,
      ...(version === undefined ? {} : { version }),
    }));
  },
});

const appPicture = v.object({ url: v.string(), takenAt: v.number() });

/**
 * How the app looked at each checkpoint that has a picture, and now (#352). Not in `list`, which
 * every open chat reads. Checkpoints that share a picture get the same address.
 */
export const pictures = query({
  args: { projectId: v.id("projects") },
  returns: v.object({
    now: v.union(appPicture, v.null()),
    versions: v.array(appPicture.extend({ checkpointId: v.id("checkpoints") })),
  }),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    const cover = await currentCover(ctx, projectId);
    const taken = (await newestCheckpoints(ctx, projectId)).flatMap(({ _id, picture }) => (picture ? [{ checkpointId: _id, ...picture }] : []));
    const ids = [...new Set([...(cover ? [cover] : []), ...taken].map(({ storageId }) => storageId))];
    const urls = new Map(await Promise.all(ids.map(async (id) => [id, await ctx.storage.getUrl(id)] as const)));
    const url = cover && urls.get(cover.storageId);
    return {
      now: cover && url ? { url, takenAt: cover.takenAt } : null,
      versions: taken.flatMap(({ checkpointId, storageId, takenAt }) => {
        const url = urls.get(storageId);
        return url ? [{ checkpointId, url, takenAt }] : [];
      }),
    };
  },
});

/** The caller's checkpoint. */
async function getOwnedCheckpoint(ctx: QueryCtx, checkpointId: Id<"checkpoints">) {
  const identity = await verifyAuth(ctx);
  const checkpoint = await ctx.db.get("checkpoints", checkpointId);
  if (!checkpoint) {
    throw appError("NOT_FOUND", "Checkpoint not found");
  }
  await getOwnedProject(ctx, checkpoint.projectId, identity.subject);
  return checkpoint;
}

/**
 * What the owner should know before restoring a checkpoint: how the app looked, and
 * whether it brings back the folder of a second repository the project no longer has.
 */
export const restoreInfo = query({
  args: { checkpointId: v.id("checkpoints") },
  returns: v.object({
    picture: v.union(appPicture, v.null()),
    // `sendsTo`: where a push then sends the folder's files, when that is known.
    oldRepository: v.union(v.object({ repo: v.string(), path: v.string(), sendsTo: v.union(v.string(), v.null()) }), v.null()),
  }),
  handler: async (ctx, { checkpointId }) => {
    const { projectId, picture, folderRepo: then } = await getOwnedCheckpoint(ctx, checkpointId);
    const url = picture && (await ctx.storage.getUrl(picture.storageId));
    const project = await ctx.db.get("projects", projectId);
    const now = project?.folderRepo;
    // Another repository in the same folder gets the files; one elsewhere sends nothing while its folder is gone.
    const sendsTo = !now ? project?.githubSync?.repo : now.path === then?.path ? now.sync.repo : undefined;
    return {
      picture: picture && url ? { url, takenAt: picture.takenAt } : null,
      oldRepository: then && then.repo !== now?.sync.repo ? { ...then, sendsTo: sendsTo ?? null } : null,
    };
  },
});

/** The project's newest agent run in progress, if any. An answer beside it changes nothing, so it isn't one (ADR 0024). */
export async function runningAgent(ctx: QueryCtx, projectId: Id<"projects">) {
  const processing = ctx.db
    .query("messages")
    .withIndex("by_project_status", (q) =>
      q.eq("projectId", projectId).eq("status", "processing"),
    )
    .order("desc");
  for await (const message of processing) if (!message.aside) return message;
  return null;
}

/** A running agent would keep writing over the restored files. */
export async function assertNoRunningAgent(
  ctx: QueryCtx,
  projectId: Id<"projects">,
  action: string,
) {
  if (await runningAgent(ctx, projectId)) {
    // Typed, so the message survives production redaction and a pull job can
    // tell it apart from a transient failure (#343).
    throw appError("CONFLICT", `Stop the running agent before ${action}`);
  }
}

/**
 * Restores a checkpoint. Snapshots the current files first, in the same
 * transaction, and returns that snapshot's id so the restore can be undone
 * by restoring it (#259).
 */
export const restore = mutation({
  args: { checkpointId: v.id("checkpoints") },
  returns: v.id("checkpoints"),
  handler: async (ctx, args) => {
    const checkpoint = await getOwnedCheckpoint(ctx, args.checkpointId);
    await assertNoRunningAgent(ctx, checkpoint.projectId, "restoring");
    return await restoreWithUndo(ctx, checkpoint);
  },
});

/** Server cancel route: restore only an ended run owned by the authenticated user. */
export const restoreStoppedRun = mutation({
  args: {
    internalKey: v.string(),
    ownerId: v.string(),
    messageId: v.id("messages"),
  },
  returns: v.union(v.id("checkpoints"), v.null()),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const message = await ctx.db.get("messages", args.messageId);
    if (!message) throw appError("NOT_FOUND", "Message not found");
    await getOwnedProject(ctx, message.projectId, args.ownerId);
    // Refuses this run too until it has ended. One that finished just before the Stop is restored as well.
    await assertNoRunningAgent(ctx, message.projectId, "restoring");
    const checkpoint = await ctx.db.query("checkpoints")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .first();
    if (!checkpoint) return null;
    return await restoreWithUndo(ctx, checkpoint);
  },
});

/**
 * Deletes a file or folder from the explorer. Snapshots the project first,
 * in the same transaction, and returns the snapshot's id so the delete can
 * be undone by restoring it (#259). Null when the project is too big to
 * snapshot: the delete still happens, just without an undo.
 */
export const deleteFileWithUndo = mutation({
  args: { id: v.id("files") },
  returns: v.union(v.id("checkpoints"), v.null()),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const { file } = await getOwnedFile(ctx, args.id, identity.subject);
    const undoCheckpointId = await createUndoCheckpoint(ctx, {
      projectId: file.projectId,
      label: `Before deleting ${file.name}`,
    });
    await deleteFileTree(ctx, file);
    await ctx.db.patch("projects", file.projectId, { updatedAt: Date.now() });
    await markEntryChanged(ctx, file.projectId);
    return undoCheckpointId;
  },
});

/** Largest side of a file the chat diffs, in characters (#225). */
export const MAX_DIFF_CHARS = 200_000;

/**
 * Most rows (or live files) one side of a run's diff reads. Each row carries
 * its text, so a run that moved a big folder gets no diff rather than a query
 * over Convex's read limits.
 */
export const MAX_DIFF_FILES = 200;

/** Most text one side may hold: both sides, one row over each, stay below Convex's 16 MiB. */
const MAX_DIFF_BYTES = 6 * 1024 * 1024;

/** What `unifiedMergeView` uses by default, so the counts match the dialog. */
const DIFF_CONFIG = { scanLimit: 500 };

/** One side of a changed file: its text, or its blob when binary. */
interface FileState {
  content?: string;
  storageId?: Id<"_storage">;
}

const countLines = (text: string) =>
  text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

/** Lines added and removed going from `before` to `after`. */
export function lineDelta(before: string, after: string) {
  if (before === "" || after === "") {
    return { additions: countLines(after), deletions: countLines(before) };
  }
  const a = Text.of(before.split("\n"));
  const b = Text.of(after.split("\n"));
  // A chunk ends one past its last line, or at its start when it has none.
  const lines = (doc: Text, from: number, to: number) =>
    to > from ? doc.lineAt(to - 1).number - doc.lineAt(from).number + 1 : 0;
  let additions = 0;
  let deletions = 0;
  for (const chunk of Chunk.build(a, b, DIFF_CONFIG)) {
    deletions += lines(a, chunk.fromA, chunk.toA);
    additions += lines(b, chunk.fromB, chunk.toB);
  }
  return { additions, deletions };
}

/** Whether `path` is one of the targets or inside one (a folder stands for its contents). */
const isUnder = (path: string, targets: string[]) =>
  targets.some((target) => path === target || path.startsWith(`${target}/`));

/** The checkpoint's files at or under each target path; null past MAX_DIFF_FILES rows or MAX_DIFF_BYTES. */
async function checkpointState(
  ctx: QueryCtx,
  checkpointId: Id<"checkpoints">,
  targets: string[],
) {
  const state = new Map<string, FileState>();
  let read = 0;
  let bytes = 0;
  for (const target of targets) {
    const ranges = [
      ctx.db
        .query("checkpointFiles")
        .withIndex("by_checkpoint_and_path", (q) =>
          q.eq("checkpointId", checkpointId).eq("path", target),
        ),
      // "0" sorts right after "/", so this is everything under the folder.
      ctx.db
        .query("checkpointFiles")
        .withIndex("by_checkpoint_and_path", (q) =>
          q.eq("checkpointId", checkpointId).gte("path", `${target}/`).lt("path", `${target}0`),
        ),
    ];
    for (const range of ranges) {
      for await (const row of range) {
        bytes += getConvexSize(row);
        if (++read > MAX_DIFF_FILES || bytes > MAX_DIFF_BYTES) return null;
        if (row.type === "file") {
          state.set(row.path, { content: row.content, storageId: row.storageId });
        }
      }
    }
  }
  return state;
}

/** The project's current files at or under each target path; null past MAX_DIFF_FILES or MAX_DIFF_BYTES. */
async function liveState(ctx: QueryCtx, projectId: Id<"projects">, targets: string[]) {
  const files = await ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(MAX_PROJECT_FILES);
  const matches = withPaths(files).filter(
    ({ file, path }) => file.type === "file" && isUnder(path, targets),
  );
  if (matches.length > MAX_DIFF_FILES) return null;
  const state = new Map<string, FileState>();
  let bytes = 0;
  for (const { file, path } of matches) {
    const content = file.storageId ? undefined : await readFileContent(ctx, file);
    bytes += getConvexSize(content);
    if (bytes > MAX_DIFF_BYTES) return null;
    state.set(path, { content, storageId: file.storageId });
  }
  return state;
}

/** The paths the checkpoint's run wrote (a folder stands for its contents). */
const runTargets = async (ctx: QueryCtx, { messageId }: Doc<"checkpoints">) => {
  const message = messageId && (await ctx.db.get("messages", messageId));
  return runWrittenPaths((message && (await readRun(ctx, message)).steps) ?? []);
};

/**
 * The files the checkpoint's run changed, before and after it (#225), or just
 * `only` when given. Only the paths the run wrote count, so manual edits to
 * other files don't show. After is the snapshot taken before the project's
 * next run, or the live files when this is the latest run. Null when there
 * is too much to diff: too many files, or too much text.
 */
async function runChanges(ctx: QueryCtx, checkpoint: Doc<"checkpoints">, only?: string) {
  if (only === undefined) return await changesOfRuns(ctx, [checkpoint]);
  const written = await runTargets(ctx, checkpoint);
  return await changesBetween(ctx, checkpoint, checkpoint, isUnder(only, written) ? [only] : []);
}

/** What several runs of a project changed together, given their checkpoints oldest first; see `runChanges`. */
export async function changesOfRuns(ctx: QueryCtx, runs: Doc<"checkpoints">[]) {
  const written = [...new Set((await Promise.all(runs.map((run) => runTargets(ctx, run)))).flat())];
  // A file inside a folder the runs also wrote is read with the folder.
  const targets = written.filter((target) => !written.some((other) => target.startsWith(`${other}/`)));
  return await changesBetween(ctx, runs[0], runs[runs.length - 1], targets);
}

/** What differs at `targets` between `first` and the state after `last`'s run. */
async function changesBetween(
  ctx: QueryCtx,
  first: Doc<"checkpoints">,
  last: Doc<"checkpoints">,
  targets: string[],
) {
  if (targets.length === 0) return [];

  const next = await ctx.db
    .query("checkpoints")
    .withIndex("by_project", (q) =>
      q.eq("projectId", last.projectId).gt("_creationTime", last._creationTime),
    )
    .first();
  const before = await checkpointState(ctx, first._id, targets);
  if (!before) return null;
  const after = next
    ? await checkpointState(ctx, next._id, targets)
    : await liveState(ctx, last.projectId, targets);
  if (!after) return null;

  return [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .map((path) => ({ path, before: before.get(path), after: after.get(path) }))
    .filter(
      ({ before, after }) =>
        before?.content !== after?.content || before?.storageId !== after?.storageId,
    );
}

/** A change as listed in the chat: status and line counts, no contents. */
function summarize({ path, before, after }: NonNullable<Awaited<ReturnType<typeof runChanges>>>[number]) {
  const binary = Boolean(before?.storageId || after?.storageId);
  const a = before?.content ?? "";
  const b = after?.content ?? "";
  const tooLarge = !binary && Math.max(a.length, b.length) > MAX_DIFF_CHARS;
  return {
    path,
    status: !before ? ("added" as const) : !after ? ("deleted" as const) : ("modified" as const),
    binary,
    tooLarge,
    ...(binary || tooLarge ? {} : lineDelta(a, b)),
  };
}

const comparisonScope = v.optional(v.literal("project"));
const changeValidator = v.object({
  path: v.string(),
  status: v.union(v.literal("added"), v.literal("modified"), v.literal("deleted")),
  binary: v.boolean(),
  tooLarge: v.boolean(),
  additions: v.optional(v.number()),
  deletions: v.optional(v.number()),
});

/**
 * The files a run changed, with line counts; no contents (#225). Null when
 * the run touched more than MAX_DIFF_FILES files or MAX_DIFF_BYTES of text.
 */
export const listChanges = query({
  args: { checkpointId: v.id("checkpoints"), scope: comparisonScope },
  returns: v.union(v.array(changeValidator), v.null()),
  handler: async (ctx, args) => {
    const checkpoint = await getOwnedCheckpoint(ctx, args.checkpointId);
    const changes = args.scope === "project" ? await projectChanges(ctx, checkpoint) : await runChanges(ctx, checkpoint);
    return changes?.map(summarize) ?? null;
  },
});

/**
 * One changed file's text before and after the run, or null when the run
 * didn't change it. Binary and too-large files come without contents.
 */
export const fileDiff = query({
  args: { checkpointId: v.id("checkpoints"), path: v.string(), scope: comparisonScope },
  returns: v.union(changeValidator.extend({ before: v.optional(v.string()), after: v.optional(v.string()) }), v.null()),
  handler: async (ctx, args) => {
    const checkpoint = await getOwnedCheckpoint(ctx, args.checkpointId);
    const changes = args.scope === "project"
      ? await projectChanges(ctx, checkpoint, args.path)
      : await runChanges(ctx, checkpoint, args.path);
    const change = changes?.find(({ path }) => path === args.path);
    if (!change) return null;
    const summary = summarize(change);
    if (summary.binary || summary.tooLarge) return summary;
    return { ...summary, before: change.before?.content ?? "", after: change.after?.content ?? "" };
  },
});

/** The folder at `segments` (undefined: the root); missing ones are created, or give null. */
async function folderAt(
  ctx: MutationCtx,
  projectId: Id<"projects">,
  segments: string[],
  create: boolean,
) {
  let parentId: Id<"files"> | undefined;
  for (const name of segments) {
    const folder = await findSibling(ctx, { projectId, parentId, name, type: "folder" });
    if (folder) {
      parentId = folder._id;
    } else if (create) {
      parentId = await ctx.db.insert("files", {
        projectId,
        parentId,
        name,
        type: "folder",
        updatedAt: Date.now(),
      });
    } else {
      return null;
    }
  }
  return parentId;
}

/**
 * Puts one file back as it was before the checkpoint's run (#225): rewritten,
 * recreated with its folders, or deleted when the run created it. Other files
 * are left alone.
 * shortcut: whole file only; hunk revert (#225 follow-up) would add an optional range.
 */
export const revertFile = mutation({
  args: { checkpointId: v.id("checkpoints"), path: v.string(), scope: comparisonScope },
  returns: v.null(),
  handler: async (ctx, args) => {
    const checkpoint = await getOwnedCheckpoint(ctx, args.checkpointId);
    const { projectId } = checkpoint;
    await assertNoRunningAgent(ctx, projectId, "reverting");
    validateComparisonPath(args.path);
    // Run callers may only overwrite paths written by that run.
    if (args.scope !== "project" && !isUnder(args.path, await runTargets(ctx, checkpoint))) {
      throw appError("NOT_FOUND", "This run didn't change that file");
    }

    const row = (
      await ctx.db
        .query("checkpointFiles")
        .withIndex("by_checkpoint_and_path", (q) =>
          q.eq("checkpointId", checkpoint._id).eq("path", args.path),
        )
        .take(2)
    ).find((candidate) => candidate.type === "file");
    const segments = args.path.split("/");
    const name = segments.pop()!;
    // Folders are only recreated when there is a file to put back.
    const parentId = await folderAt(ctx, projectId, segments, Boolean(row));
    const live =
      parentId === null
        ? null
        : await findSibling(ctx, { projectId, parentId, name, type: "file" });

    const now = Date.now();
    if (!row) {
      if (!live) return null;
      await deleteFileTree(ctx, live);
    } else if (live) {
      if (live.storageId !== row.storageId) {
        await ctx.db.patch("files", live._id, { storageId: row.storageId, updatedAt: now });
        if (live.storageId) await releaseStorageIfUnreferenced(ctx, live.storageId);
      }
      if ((await readFileContent(ctx, live)) !== row.content) {
        await writeFileContent(ctx, live, row.content);
      }
    } else {
      const fileId = await ctx.db.insert("files", {
        projectId,
        parentId: parentId ?? undefined,
        name,
        type: "file",
        storageId: row.storageId,
        updatedAt: now,
      });
      if (row.content !== undefined) {
        await insertFileContent(ctx, fileId, projectId, row.content);
      }
    }
    await ctx.db.patch("projects", projectId, { updatedAt: now });
    await markEntryChanged(ctx, projectId);
    return null;
  },
});
