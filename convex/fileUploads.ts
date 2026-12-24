import { v } from "convex/values";

import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_TEXT_BYTES,
  SECRET_UPLOAD_REFUSAL,
  uploadTooLargeMessage,
} from "../src/features/projects/upload-limits";
import { keepBothName, uploadEntryName } from "../src/features/projects/upload-names";
import { textFromUtf8Bytes } from "../src/features/projects/utf8-text";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { recordPackageJsonReady } from "./activationEvents";
import { verifyAuth } from "./auth";
import { createCheckpoint, MAX_CHECKPOINT_FILES } from "./checkpoints";
import { appError } from "./errors";
import { insertFileContent, writeFileContent } from "./fileContents";
import { assertProjectFolder, findSibling } from "./files";
import { getUnclaimedStorage, releaseStorageIfUnreferenced } from "./projectCascade";
import { getOwnedProject, touchProject } from "./projects";
import { isSecretPath } from "./secretFiles";

const conflictChoice = v.union(v.literal("replace"), v.literal("keepBoth"));

const replaceArgs = {
  onConflict: v.optional(conflictChoice),
  /** The checkpoint an earlier replacement of the same batch took: one undo per batch. */
  undoCheckpointId: v.optional(v.id("checkpoints")),
  /** The user was told that this project is too large to undo a replace. */
  withoutUndo: v.optional(v.boolean()),
};

const saveResult = v.union(
  v.object({
    status: v.literal("saved"),
    fileId: v.id("files"),
    name: v.string(),
    undoCheckpointId: v.union(v.id("checkpoints"), v.null()),
  }),
  // canUndo: a replace can be undone, so false must be told before it is confirmed.
  v.object({ status: v.literal("conflict"), name: v.string(), canUndo: v.boolean() }),
  v.object({ status: v.literal("error"), message: v.string() }),
);

type SaveResult =
  | {
      status: "saved";
      fileId: Id<"files">;
      name: string;
      undoCheckpointId: Id<"checkpoints"> | null;
    }
  | { status: "conflict"; name: string; canUndo: boolean }
  | { status: "error"; message: string };

type PeekResult =
  | { ok: true; size: number; conflict: { canUndo: boolean } | null }
  | { ok: false; message: string; release: boolean };

/** Owner's project that can still receive files. */
const writableProject = async (
  ctx: QueryCtx | MutationCtx,
  projectId: Id<"projects">,
  ownerId: string,
) => {
  const project = await getOwnedProject(ctx, projectId, ownerId);
  if (project.archivedAt !== undefined) {
    throw appError("FORBIDDEN", "This project is archived. Restore it to add files.");
  }
  return project;
};

const siblingNames = async (
  ctx: QueryCtx | MutationCtx,
  projectId: Id<"projects">,
  parentId: Id<"files"> | undefined,
) => {
  const rows = await ctx.db
    .query("files")
    .withIndex("by_project_and_parent_and_name", (q) =>
      q.eq("projectId", projectId).eq("parentId", parentId),
    )
    .take(5000);
  return rows.filter((row) => row.type === "file").map((row) => row.name);
};

/** Whether a checkpoint can still snapshot the project whole. */
const canSnapshot = async (ctx: QueryCtx | MutationCtx, projectId: Id<"projects">) => {
  const rows = await ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(MAX_CHECKPOINT_FILES + 1);
  return rows.length <= MAX_CHECKPOINT_FILES;
};

/** Whether the project is still small enough to restore an upload's checkpoint. */
export const canUndo = query({
  args: { projectId: v.id("projects") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);
    return await canSnapshot(ctx, args.projectId);
  },
});

const releaseIfUnclaimed = async (ctx: MutationCtx, storageId: Id<"_storage">) => {
  try {
    await getUnclaimedStorage(ctx, storageId);
  } catch {
    return;
  }
  await ctx.storage.delete(storageId);
};

export const generateUploadUrl = mutation({
  args: { projectId: v.id("projects") },
  returns: v.string(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await writableProject(ctx, args.projectId, identity.subject);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Drops a blob this upload never claimed. A blob another row holds is left alone. */
export const releaseUpload = mutation({
  args: { projectId: v.id("projects"), storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);
    await releaseIfUnclaimed(ctx, args.storageId);
    return null;
  },
});

/** Folder for a dropped path; reuses one that already has this name. */
export const ensureFolder = mutation({
  args: {
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    name: v.string(),
  },
  returns: v.id("files"),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await writableProject(ctx, args.projectId, identity.subject);
    await assertProjectFolder(ctx, args.projectId, args.parentId);
    const name = uploadEntryName(args.name);
    if (!name) throw appError("INVALID_ARGUMENT", "That folder name can't be used.");
    const existing = await findSibling(ctx, { ...args, name, type: "folder" });
    if (existing) return existing._id;
    const folderId = await ctx.db.insert("files", {
      projectId: args.projectId,
      name,
      type: "folder",
      parentId: args.parentId,
      updatedAt: Date.now(),
    });
    await touchProject(ctx, project);
    return folderId;
  },
});

export const peekUpload = internalMutation({
  args: {
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    name: v.string(),
    storageId: v.id("_storage"),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      size: v.number(),
      conflict: v.union(v.object({ canUndo: v.boolean() }), v.null()),
    }),
    v.object({
      ok: v.literal(false),
      message: v.string(),
      release: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await writableProject(ctx, args.projectId, identity.subject);

    const name = uploadEntryName(args.name);
    if (!name) {
      return { ok: false as const, message: "That file name can't be used.", release: true };
    }
    if (isSecretPath(name)) {
      return { ok: false as const, message: SECRET_UPLOAD_REFUSAL, release: true };
    }

    try {
      await assertProjectFolder(ctx, args.projectId, args.parentId);
    } catch {
      return { ok: false as const, message: "Parent folder not found", release: true };
    }

    let size: number;
    try {
      size = (await getUnclaimedStorage(ctx, args.storageId)).size;
    } catch {
      return { ok: false as const, message: "Upload not found", release: false };
    }
    if (size > MAX_UPLOAD_FILE_BYTES) {
      return { ok: false as const, message: uploadTooLargeMessage(), release: true };
    }

    const sibling = await findSibling(ctx, {
      projectId: args.projectId,
      parentId: args.parentId,
      name,
      type: "file",
    });
    const conflict = sibling && { canUndo: await canSnapshot(ctx, args.projectId) };
    return { ok: true as const, size, conflict };
  },
});

export const commitUpload = internalMutation({
  args: {
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    name: v.string(),
    storageId: v.id("_storage"),
    content: v.optional(v.string()),
    ...replaceArgs,
  },
  returns: saveResult,
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await writableProject(ctx, args.projectId, identity.subject);
    const name = uploadEntryName(args.name);
    if (!name) {
      await releaseIfUnclaimed(ctx, args.storageId);
      return { status: "error" as const, message: "That file name can't be used." };
    }
    if (isSecretPath(name)) {
      await releaseIfUnclaimed(ctx, args.storageId);
      return { status: "error" as const, message: SECRET_UPLOAD_REFUSAL };
    }

    await assertProjectFolder(ctx, args.projectId, args.parentId);
    const blob = await getUnclaimedStorage(ctx, args.storageId);
    if (blob.size > MAX_UPLOAD_FILE_BYTES) {
      await ctx.storage.delete(args.storageId);
      return { status: "error" as const, message: uploadTooLargeMessage() };
    }

    if (args.content !== undefined && new TextEncoder().encode(args.content).byteLength > MAX_UPLOAD_TEXT_BYTES) {
      await ctx.storage.delete(args.storageId);
      return { status: "error" as const, message: "This text file is too large to open in the editor." };
    }

    if (args.undoCheckpointId) {
      const checkpoint = await ctx.db.get("checkpoints", args.undoCheckpointId);
      if (checkpoint?.projectId !== args.projectId) {
        await ctx.storage.delete(args.storageId);
        return { status: "error" as const, message: "Checkpoint not found" };
      }
    }

    let targetName = name;
    const existing = await findSibling(ctx, {
      projectId: args.projectId,
      parentId: args.parentId,
      name,
      type: "file",
    });

    if (existing && !args.onConflict) {
      return { status: "conflict" as const, name, canUndo: await canSnapshot(ctx, args.projectId) };
    }

    if (existing && args.onConflict === "keepBoth") {
      targetName = keepBothName(name, await siblingNames(ctx, args.projectId, args.parentId));
    }

    // No lock check: a lock stops AI edits only, the owner can still change the file (#307).
    if (existing && args.onConflict === "replace") {
      let undoCheckpointId = args.undoCheckpointId ?? null;
      if (!undoCheckpointId) {
        if (await canSnapshot(ctx, args.projectId)) {
          undoCheckpointId = await createCheckpoint(ctx, {
            projectId: args.projectId,
            label: `Before replacing ${existing.name}`,
          });
        } else if (!args.withoutUndo) {
          return { status: "conflict" as const, name, canUndo: false };
        }
      }
      await replaceFile(ctx, existing, args.storageId, args.content);
      await touchProject(ctx, project);
      return {
        status: "saved" as const,
        fileId: existing._id,
        name: existing.name,
        undoCheckpointId,
      };
    }

    const fileId = await insertUploadedFile(ctx, {
      projectId: args.projectId,
      parentId: args.parentId,
      name: targetName,
      storageId: args.storageId,
      content: args.content,
    });
    await recordPackageJsonReady(ctx, { projectId: args.projectId, name: targetName });
    await touchProject(ctx, project);
    return { status: "saved" as const, fileId, name: targetName, undoCheckpointId: null };
  },
});

async function insertUploadedFile(
  ctx: MutationCtx,
  args: {
    projectId: Id<"projects">;
    parentId: Id<"files"> | undefined;
    name: string;
    storageId: Id<"_storage">;
    content: string | undefined;
  },
) {
  const now = Date.now();
  if (args.content !== undefined) {
    const fileId = await ctx.db.insert("files", {
      projectId: args.projectId,
      name: args.name,
      type: "file",
      parentId: args.parentId,
      updatedAt: now,
    });
    await insertFileContent(ctx, fileId, args.projectId, args.content);
    await ctx.storage.delete(args.storageId);
    return fileId;
  }
  return await ctx.db.insert("files", {
    projectId: args.projectId,
    name: args.name,
    type: "file",
    storageId: args.storageId,
    parentId: args.parentId,
    updatedAt: now,
  });
}

async function replaceFile(
  ctx: MutationCtx,
  file: Doc<"files">,
  storageId: Id<"_storage">,
  content: string | undefined,
) {
  const previous = file.storageId;
  if (content !== undefined) {
    await writeFileContent(ctx, file, content);
    await ctx.db.patch("files", file._id, { storageId: undefined, updatedAt: Date.now() });
    await ctx.storage.delete(storageId);
  } else {
    await writeFileContent(ctx, file, undefined);
    await ctx.db.patch("files", file._id, { storageId, updatedAt: Date.now() });
  }
  if (previous && previous !== storageId) {
    await releaseStorageIfUnreferenced(ctx, previous);
  }
}

/**
 * Saves one uploaded blob as a project file. Size comes from storage metadata.
 * Text the editor can open is stored as content; everything else stays binary.
 */
export const saveUploadedFile = action({
  args: {
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    name: v.string(),
    storageId: v.id("_storage"),
    ...replaceArgs,
  },
  returns: saveResult,
  handler: async (ctx, args): Promise<SaveResult> => {
    await verifyAuth(ctx);
    const peek: PeekResult = await ctx.runMutation(internal.fileUploads.peekUpload, {
      projectId: args.projectId,
      parentId: args.parentId,
      name: args.name,
      storageId: args.storageId,
    });
    if (!peek.ok) {
      if (peek.release) {
        await ctx.runMutation(internal.fileUploads.releaseOwnedUpload, {
          projectId: args.projectId,
          storageId: args.storageId,
        });
      }
      return { status: "error" as const, message: peek.message };
    }
    if (peek.conflict && !args.onConflict) {
      return { status: "conflict" as const, name: args.name.trim(), canUndo: peek.conflict.canUndo };
    }

    let content: string | undefined;
    if (peek.size <= MAX_UPLOAD_TEXT_BYTES) {
      const blob = await ctx.storage.get(args.storageId);
      if (!blob) return { status: "error" as const, message: "Upload not found" };
      const text = textFromUtf8Bytes(new Uint8Array(await blob.arrayBuffer()));
      if (text !== null) content = text;
    }

    const saved: SaveResult = await ctx.runMutation(
      internal.fileUploads.commitUpload,
      content === undefined ? args : { ...args, content },
    );
    return saved;
  },
});

export const releaseOwnedUpload = internalMutation({
  args: { projectId: v.id("projects"), storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);
    await releaseIfUnclaimed(ctx, args.storageId);
    return null;
  },
});
