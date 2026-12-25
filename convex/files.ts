import { buildPathIndex, lockedPathMessage } from "../src/features/conversations/agent-steps";
import { compilePathGlob, compileSearch, MAX_SEARCH_RESULTS, SEARCH_BYTE_BUDGET, REGEX_SEARCH_BYTE_BUDGET, MAX_SEARCH_CONTENT_LOOKUPS, SEARCH_TRUNCATED } from "../src/features/conversations/file-search";
import { validateInternalKey } from "./internalKey";
import { getConvexSize, v } from "convex/values";

import { internal } from "./_generated/api";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import {
  filesPart,
  filesPartValidator,
  insertFileContent,
  readFileContent,
  transferFileValidator,
  withContents,
  withoutContent,
  writeFileContent,
} from "./fileContents";
import { readBatch, releaseStorageIfUnreferenced } from "./projectCascade";
import { getOwnedProject, touchProject } from "./projects";
import { isSecretPath, withoutSecretFiles } from "./secretFiles";
import schema from "./schema";
import { isPrivatePath, splitFolderRepo, transferableTree } from "./projectTransfer";
import { recordPackageJsonReady } from "./activationEvents";
import { Doc, Id } from "./_generated/dataModel";

/** Most files read from one project or folder at once (#53). */
export const MAX_PROJECT_FILES = 5000;

// File and parent ids come from the client or from model output, so every file
// and parent folder a write touches must belong to that write's project (#209, #239).
export const getProjectFile = async (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  fileId: Id<"files">
) => {
  const file = await ctx.db.get("files", fileId);
  return file && file.projectId === projectId ? file : null;
};

export const assertProjectFolder = async (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  parentId: Id<"files"> | undefined
) => {
  if (!parentId) return;
  const parent = await getProjectFile(ctx, projectId, parentId);
  if (!parent || parent.type !== "folder") {
    throw new Error("Parent folder not found");
  }
};

// `fileId` and the folders above it, nearest first.
const withAncestors = async (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  fileId: Id<"files"> | undefined
) => {
  const chain: Doc<"files">[] = [];
  for (let id = fileId; id; ) {
    const file = await getProjectFile(ctx, projectId, id);
    if (!file) break;
    chain.push(file);
    id = file.parentId;
  }
  return chain;
};

const chainPath = (chain: Doc<"files">[]) =>
  chain.map((file) => file.name).reverse().join("/");

/**
 * The path of `name` inside folder `fileId` (or of `fileId` itself), if it or a
 * folder above it is locked by the user (#307); null when the write may go ahead.
 */
export const lockedPath = async (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  fileId: Id<"files"> | undefined,
  name?: string
) => {
  const chain = await withAncestors(ctx, projectId, fileId);
  if (!chain.some((file) => file.locked)) return null;
  return name === undefined ? chainPath(chain) : `${chainPath(chain)}/${name}`;
};

/** Like `lockedPath`, but a folder is also locked by a locked file or folder inside it. */
export const lockedPathUnder = async (ctx: QueryCtx, file: Doc<"files">) => {
  const own = await lockedPath(ctx, file.projectId, file._id);
  if (own || file.type !== "folder") return own;
  const locked = ctx.db
    .query("files")
    .withIndex("by_project_and_locked", (q) =>
      q.eq("projectId", file.projectId).eq("locked", true)
    );
  // Bounded by what the user locked by hand.
  for await (const row of locked) {
    const chain = await withAncestors(ctx, file.projectId, row._id);
    if (chain.some((ancestor) => ancestor._id === file._id)) return chainPath(chain);
  }
  return null;
};

/** The tool error the agent reads for a locked path (#307). */
export const lockedError = (path: string) =>
  appError("FORBIDDEN", lockedPathMessage(path));

/** The caller's file and its project, which must not be mid-deletion (#212). */
export const getOwnedFile = async (
  ctx: QueryCtx,
  id: Id<"files">,
  ownerId: string
) => {
  const file = await ctx.db.get("files", id);
  if (!file) throw appError("NOT_FOUND", "File not found");
  const project = await getOwnedProject(ctx, file.projectId, ownerId);
  return { file, project };
};

/** Another file or folder with this name and type in the same folder, if any. */
export const findSibling = async (
  ctx: QueryCtx,
  file: Pick<Doc<"files">, "projectId" | "parentId" | "name" | "type">,
  exceptId?: Id<"files">
) => {
  const sameName = ctx.db
    .query("files")
    .withIndex("by_project_and_parent_and_name", (q) =>
      q
        .eq("projectId", file.projectId)
        .eq("parentId", file.parentId)
        .eq("name", file.name)
    );
  // Bounded: these writes keep one file and one folder per name in a folder.
  for await (const sibling of sameName) {
    if (sibling.type === file.type && sibling._id !== exceptId) return sibling;
  }
  return null;
};

/**
 * Deletes a file, or a folder and everything under it. A folder's contents go
 * in scheduled batches (`deleteFolderContents`), so a folder of any size stays
 * inside one transaction's limits (#212). Root removal is the logical delete:
 * checkpoints exclude orphan descendants and restore reconciles their rows
 * before recreating the tree with new ids, safe from these queued batches.
 * Returns the bytes of text it had to read to delete the file.
 */
export const deleteFileTree = async (
  ctx: MutationCtx,
  file: Doc<"files">,
): Promise<number> => {
  // Any file can hold a row (updateFile doesn't check the type), so always look.
  const content = await writeFileContent(ctx, file, undefined);
  await ctx.db.delete("files", file._id);

  // Then its blob, unless another file or checkpoint still uses it
  if (file.storageId) {
    await releaseStorageIfUnreferenced(ctx, file.storageId);
  }

  if (file.type === "folder") {
    await ctx.scheduler.runAfter(0, internal.files.deleteFolderContents, {
      projectId: file.projectId,
      parentId: file._id,
    });
  }
  return content ? getConvexSize(content) : 0;
};

/** One batch of a deleted folder's children; reschedules itself until done. */
export const deleteFolderContents = internalMutation({
  args: { projectId: v.id("projects"), parentId: v.id("files") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const children = ctx.db
      .query("files")
      .withIndex("by_project_and_parent_and_name", (q) =>
        q.eq("projectId", args.projectId).eq("parentId", args.parentId)
      );
    // Each child's text is read to delete it, so it counts toward the batch.
    const { more } = await readBatch(children, (child) => deleteFileTree(ctx, child));

    if (more) {
      await ctx.scheduler.runAfter(0, internal.files.deleteFolderContents, args);
    }
    return null;
  },
});

export const getFiles = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const files = await ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(MAX_PROJECT_FILES);
    return withoutContent(files);
  },
});

/** Sent nowhere until the owner decides: its files could be anywhere in the project. */
export const FOLDER_REPO_GONE =
  "The folder of your second repository is gone. Restore a checkpoint that has it, or remove the second repository in Source control.";

/** The files a transfer may have, after the server file gate. */
async function filesToTransfer(ctx: QueryCtx, projectId: Id<"projects">, forBuild = false, allowPartial = false, without?: Doc<"projects">["folderRepo"]) {
  const all = await ctx.db.query("files")
    .withIndex("by_project", q => q.eq("projectId", projectId))
    .take(MAX_PROJECT_FILES + (allowPartial ? 0 : 1));
  if (all.length > MAX_PROJECT_FILES) throw appError("LIMIT_EXCEEDED", `Too many files and folders to export (maximum ${MAX_PROJECT_FILES}). Remove generated or unused files, or split this project before retrying.`);
  const files = without ? splitFolderRepo(all, without)?.outside : all;
  if (!files) throw appError("CONFLICT", FOLDER_REPO_GONE);
  // Only file basenames are secret-policy inputs; empty paths leave folders intact.
  return forBuild
    ? withoutSecretFiles(files.map(file => ({ file, path: file.type === "file" ? file.name : "" }))).map(({ file }) => file)
    : transferableTree(files);
}

/** Content and binary URLs for transfers. */
async function transferFiles(ctx: QueryCtx, projectId: Id<"projects">, ...gate: [forBuild?: boolean, allowPartial?: boolean, without?: Doc<"projects">["folderRepo"]]) {
  const selected = await filesToTransfer(ctx, projectId, ...gate);
  return await Promise.all((await withContents(ctx, projectId, selected)).map(async file => ({
    ...file, storageUrl: file.storageId ? await ctx.storage.getUrl(file.storageId) : null,
  })));
}

/**
 * Server exports use this gate; raw project reads are for credential scanning.
 * The files of a second repository are left out, so they never reach the
 * project's own one, unless the caller doesn't write to GitHub and asks for them.
 */
export const getTransferFiles = query({
  args: { internalKey: v.string(), projectId: v.id("projects"), withFolderRepo: v.optional(v.boolean()) },
  returns: v.array(transferFileValidator),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const project = args.withFolderRepo ? null : await ctx.db.get("projects", args.projectId);
    return await transferFiles(ctx, args.projectId, false, false, project?.folderRepo);
  },
});

/** `getTransferFiles` in parts, for a project with too much text for one query. The same files are left out of each part. */
export const getTransferFilesPart = query({
  args: {
    internalKey: v.string(), projectId: v.id("projects"), withFolderRepo: v.optional(v.boolean()),
    cursor: v.union(v.string(), v.null()),
  },
  returns: filesPartValidator,
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const project = args.withFolderRepo ? null : await ctx.db.get("projects", args.projectId);
    const files = await filesToTransfer(ctx, args.projectId, false, false, project?.folderRepo);
    return await filesPart(ctx, args.projectId, files, args.cursor);
  },
});

/** Agent builds retain source/runtime paths, dropping only secret files under the shared policy. */
export const getBuildFiles = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.array(transferFileValidator),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return await transferFiles(ctx, args.projectId, true);
  },
});

/** `getBuildFiles` in parts, for a project with too much text for one query. */
export const getBuildFilesPart = query({
  args: { internalKey: v.string(), projectId: v.id("projects"), cursor: v.union(v.string(), v.null()) },
  returns: filesPartValidator,
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return await filesPart(ctx, args.projectId, await filesToTransfer(ctx, args.projectId, true), args.cursor);
  },
});

/**
 * All files of a project with their text, and a download URL for binary
 * (storage) files. Used for: Download ZIP, preview
 */
export const getFilesWithUrls = query({
  args: { projectId: v.id("projects") },
  returns: v.array(transferFileValidator),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);
    return await transferFiles(ctx, args.projectId, false, true);
  },
});

/** `getFilesWithUrls` in parts, for a project with too much text for one query. Used for: Download ZIP */
export const getFilesPart = query({
  args: { projectId: v.id("projects"), cursor: v.union(v.string(), v.null()) },
  returns: filesPartValidator,
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);
    return await filesPart(ctx, args.projectId, await filesToTransfer(ctx, args.projectId, false, true), args.cursor);
  },
});

export const getFile = query({
  args: { id: v.id("files") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const file = await ctx.db.get("files", args.id);
    // Editor tabs outlive their files: a deleted file closes its tab, not the page.
    if (!file) return null;
    await getOwnedProject(ctx, file.projectId, identity.subject);

    return { ...file, content: await readFileContent(ctx, file) };
  },
});

export const filePathOf = async (ctx: QueryCtx, file: Doc<"files">) => {
  const parts = [file.name];
  let parentId = file.parentId;
  while (parentId) {
    const parent = await ctx.db.get("files", parentId);
    if (!parent || parent.projectId !== file.projectId) break;
    parts.unshift(parent.name);
    parentId = parent.parentId;
  }
  return parts.join("/");
};

/** Download URL for one stored file the owner is viewing. Null when there is none. */
export const getFileStorageUrl = query({
  args: { id: v.id("files") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const file = await ctx.db.get("files", args.id);
    if (!file) return null;
    await getOwnedProject(ctx, file.projectId, identity.subject);
    if (!file.storageId) return null;
    // Same private-path gate as the transfer URLs.
    if (isPrivatePath(await filePathOf(ctx, file), file.type)) return null;
    return await ctx.storage.getUrl(file.storageId);
  },
});

/**
 * Builds the full path to a file by traversing up the parent chain.
 *
 * Input:  A file ID (e.g., the ID of "button.tsx")
 * Output: Array of ancestors from root to file: [{ _id, name: "src" }, { _id, name: "components" }, { _id, name: "button.tsx" }]
 *
 * Used for: Breadcrumbs navigation (src > components > button.tsx)
 */
export const getFilePath = query({
  args: { id: v.id("files") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const target = await ctx.db.get("files", args.id);
    // Same as getFile: the breadcrumbs may read a file deleted while it's open.
    if (!target) return [];
    const project = await getOwnedProject(ctx, target.projectId, identity.subject);

    const path: { _id: string; name: string }[] = [];
    let currentId: Id<"files"> | undefined = args.id;

    while (currentId) {
      const file = (await ctx.db.get("files", currentId)) as
        | Doc<"files">
        | undefined;
      // A parent from another project is never part of this file's path (#239).
      if (!file || file.projectId !== project._id) break;

      path.unshift({ _id: file._id, name: file.name });
      currentId = file.parentId;
    }

    return path;
  },
});

export const getFolderContents = query({
  args: {
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const files = await ctx.db
      .query("files")
      .withIndex("by_project_and_parent_and_name", (q) =>
        q
          .eq("projectId", args.projectId)
          .eq("parentId", args.parentId)
      )
      .take(MAX_PROJECT_FILES);

    // Sort: folders first, then files, alphabetically within each group
    return withoutContent(files).sort((a, b) => {
      // Folders come before files
      if (a.type === "folder" && b.type === "file") return -1;
      if (a.type === "file" && b.type === "folder") return 1;

      // Within same type, sort alphabetically by name
      return a.name.localeCompare(b.name);
    });
  },
});

export const createFile = mutation({
  args: {
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    name: v.string(),
    content: v.string(),
  },
  // The explorer opens the new file by this id once it's confirmed (#266).
  returns: v.id("files"),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, args.projectId, identity.subject);

    await assertProjectFolder(ctx, args.projectId, args.parentId);

    if (await findSibling(ctx, { ...args, type: "file" })) {
      throw appError("CONFLICT", "File already exists");
    }

    const now = Date.now();

    const fileId = await ctx.db.insert("files", {
      projectId: args.projectId,
      name: args.name,
      type: "file",
      parentId: args.parentId,
      updatedAt: now,
    });
    await insertFileContent(ctx, fileId, args.projectId, args.content);
    await recordPackageJsonReady(ctx, args);
    await touchProject(ctx, project);

    return fileId;
  },
});

export const createFolder = mutation({
  args: {
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, args.projectId, identity.subject);

    await assertProjectFolder(ctx, args.projectId, args.parentId);

    if (await findSibling(ctx, { ...args, type: "folder" })) {
      throw appError("CONFLICT", "Folder already exists");
    }

    const now = Date.now();

    await ctx.db.insert("files", {
      projectId: args.projectId,
      name: args.name,
      type: "folder",
      parentId: args.parentId,
      updatedAt: now,
    });

    await touchProject(ctx, project);
  },
});

export const renameFile = mutation({
  args: {
    id: v.id("files"),
    newName: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const { file, project } = await getOwnedFile(ctx, args.id, identity.subject);

    // Check if a file with the new name already exists in the same parent folder
    if (await findSibling(ctx, { ...file, name: args.newName }, args.id)) {
      throw appError(
        "CONFLICT",
        `A ${file.type} with this name already exists in this location`
      );
    }

    const now = Date.now();

    // Update the file's name
    await ctx.db.patch("files", args.id, {
      name: args.newName,
      updatedAt: now,
    });

    await touchProject(ctx, project);
  }
});

export const deleteFile = mutation({
  args: {
    id: v.id("files"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const { file, project } = await getOwnedFile(ctx, args.id, identity.subject);

    await deleteFileTree(ctx, file);

    await touchProject(ctx, project);
  }
});

export const updateFile = mutation({
  args: {
    id: v.id("files"),
    content: v.string(),
    expectedContent: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const { file, project } = await getOwnedFile(ctx, args.id, identity.subject);

    if (args.expectedContent !== undefined && (
      file.type !== "file" || file.storageId ||
      (await readFileContent(ctx, file) ?? "") !== args.expectedContent
    )) {
      throw appError("CONFLICT", "This file changed elsewhere. Reload it or choose to keep your edits.");
    }

    // Doesn't touch the `files` doc, so file lists don't re-run on every autosave.
    await writeFileContent(ctx, file, args.content);
    await touchProject(ctx, project);
    return null;
  },
});

/** Locks a file or folder (and everything in it) from AI edits, or unlocks it (#307). */
export const setLocked = mutation({
  args: { id: v.id("files"), locked: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedFile(ctx, args.id, identity.subject);
    // Unlocked rows drop the field, so the lock index holds only locked rows.
    await ctx.db.patch("files", args.id, { locked: args.locked || undefined });
    return null;
  },
});

/** Server-only agent search; the run authenticates ownership before binding projectId. */
export const searchFiles = query({
  args: {
    internalKey: v.string(), projectId: v.id("projects"), pattern: v.string(),
    isRegex: v.optional(v.boolean()), pathGlob: v.optional(v.string()),
    maxResults: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    if ((args.pathGlob?.length ?? 0) > 500) return "Error: pathGlob must be at most 500 characters.";
    if (args.maxResults !== undefined && (!Number.isInteger(args.maxResults) || args.maxResults < 1)) {
      return "Error: maxResults must be a positive integer.";
    }
    let matches: (line: string) => boolean;
    try { matches = compileSearch(args.pattern, args.isRegex); }
    catch (error) { return `Error: ${(error as Error).message}`; }
    const glob = args.pathGlob ? compilePathGlob(args.pathGlob) : undefined;
    const limit = Math.min(args.maxResults ?? 50, MAX_SEARCH_RESULTS);
    // Bound metadata too: pre-backfill file docs may still contain large text.
    const page = await ctx.db.query("files")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .paginate({ cursor: null, numItems: MAX_PROJECT_FILES, maximumBytesRead: 2 * 1024 * 1024 });
    const pathOf = buildPathIndex(page.page);
    const output: string[] = [];
    const encoder = new TextEncoder();
    const byteBudget = args.isRegex ? REGEX_SEARCH_BYTE_BUDGET : SEARCH_BYTE_BUDGET;
    let lookups = 0;
    let bytes = 0;
    let truncated = !page.isDone;
    let regexLinesTruncated = false;
    for (const file of page.page) {
      const path = pathOf(file._id);
      // Secret files are skipped before their content is read: no lines, no counts.
      if (file.type !== "file" || file.storageId || !path || isSecretPath(path) || (glob && !glob.matcher(path).matches())) continue;
      if (lookups === MAX_SEARCH_CONTENT_LOOKUPS) { truncated = true; break; }
      lookups++;
      const content = await readFileContent(ctx, file);
      if (content === undefined) continue;
      bytes += encoder.encode(content).byteLength;
      if (bytes > byteBudget) { truncated = true; break; }
      if (content.includes("\0")) continue;
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const text = lines[i];
        if (args.isRegex && text.length > 4000) regexLinesTruncated = true;
        if (!matches(args.isRegex ? text.slice(0, 4000) : text)) continue;
        if (output.length === limit) { truncated = true; break; }
        output.push(`${path}:${i + 1}: ${text.slice(0, 500)}${text.length > 500 ? "… [line clipped; read a range for full text]" : ""}`);
      }
      if (output.length === limit && truncated) break;
    }
    return [
      ...output,
      ...(truncated || regexLinesTruncated ? [SEARCH_TRUNCATED] : []),
      ...(regexLinesTruncated ? ["Regex search checked only the first 4,000 characters of each line. End anchors ($, \\b) apply at the cutoff. Use literal search to inspect the rest."] : []),
    ].join("\n") || "No matches found.";
  },
});
