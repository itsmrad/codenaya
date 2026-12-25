import { compareValues, v } from "convex/values";

import { MAX_ENV_KEY_LENGTH, MAX_ENV_VARS, isValidEnvKey } from "../src/features/integrations/env-keys";
import { publicValueSecretRule } from "../src/features/integrations/credential-guard";
import { requestLabel } from "../src/features/conversations/agent-memory";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import {
  aiProviderValidator,
  importInfoValidator,
  githubSyncValidator,
  messageEndingValidator,
  messageStepValidator,
  projectSourceValidator,
  selectedElementValidator,
  styleUsedValidator,
  stuckRunValidator,
  runModelValidator,
  styleWorldValidator,
  todoValidator,
} from "./schema";
import { finishRun, refuseHandoff, runOfMessage } from "./botRunEnd";
import { MAX_CHECKPOINT_FILES, createCheckpoint } from "./checkpoints";
import { runsSince, syncedAt } from "./githubSync";
import { endRun } from "./runEndings";
import { stopGoal } from "./chatGoals";
import { QUEUE_PAUSES, pauseForFailedImport, pauseQueue } from "./messageQueue";
import { queueGoesOn } from "./waitingMessages";
import { appError } from "./errors";
import { assertRunWriting } from "./runWrites";
import { validateInternalKey } from "./internalKey";
import { endLiveTurn, recordProgress } from "./messageSteps";
import {
  deleteRows,
  getUnclaimedStorage,
  readBatch,
  releaseBlobs,
  releaseStorageIfUnreferenced,
} from "./projectCascade";
import { assertOwnedImages, withImageUrls } from "./chatImages";
import { reportsOf } from "./chatWaits";
import {
  MAX_PROJECT_FILES,
  assertProjectFolder,
  deleteFileTree,
  findSibling,
  getProjectFile,
  lockedError,
  lockedPath,
  lockedPathUnder,
} from "./files";
import {
  filesPart,
  filesPartValidator,
  insertFileContent,
  readFileContent,
  withContents,
  withoutContent,
  writeFileContent,
} from "./fileContents";
import { folderRepoPath, isInside, withoutPrivateFiles } from "./projectTransfer";
import { scheduleAlert } from "./pushSubscriptions";
import { bumpEnvGeneration } from "./runtimeHandles";
import { isSecretPath } from "./secretFiles";
import { markEntryChanged } from "./showcaseEntry";
import { resolveProjectSkills } from "./skills";
import { countProjectBuilt } from "./stats";
import {
  recordPackageJsonReady,
  recordProjectEvent,
  recordRunStarted,
} from "./activationEvents";
import { MAX_PROJECT_CONNECTIONS, MAX_USER_CONNECTIONS } from "./integrations";
import { projectNameFromTitle } from "../src/features/projects/utils/project-name";
import {
  IMPORT_DISPATCH_FAILED,
  IMPORT_STUCK_CHECK_MS,
  MAX_IMPORT_ERROR_LENGTH,
  MAX_SKIPPED_FILE_PATH_LENGTH,
  MAX_SKIPPED_FILES_LISTED,
} from "../src/features/projects/constants";
import { MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_BYTES, isChatImageType } from "../src/features/conversations/chat-images";
import { DEFAULT_CONVERSATION_TITLE } from "../src/features/conversations/constants";
import { HANDOFF_ENDS } from "../src/features/bots/refusals";
import { clampTodos } from "../src/features/conversations/run-todos";
import { lockedPathMessage, normalizePath, runWrittenPaths, turnHeartbeat } from "../src/features/conversations/agent-steps";

/** Most messages `getRecentMessages` returns as agent context (#53). */
const MAX_RECENT_MESSAGES = 50;

/** A project runs one agent at a time; lost runs are failed by a cron. */
const MAX_PROCESSING_MESSAGES = 20;

/** Most activation events `getActivationEvents` returns; a project makes a few per run. */
const MAX_ACTIVATION_EVENTS = 200;

/** Refuse writes once the project is gone or being deleted. */
const assertProjectOpen = async (ctx: QueryCtx, projectId: Id<"projects">) => {
  const project = await ctx.db.get("projects", projectId);
  if (!project || project.deletingAt !== undefined) {
    throw appError("NOT_FOUND", "Project not found");
  }
};

export const getConversationById = query({
  args: {
    conversationId: v.id("conversations"),
    internalKey: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    return await ctx.db.get("conversations", args.conversationId);
  },
});

export const createMessage = mutation({
  args: {
    internalKey: v.string(),
    conversationId: v.id("conversations"),
    projectId: v.id("projects"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.string(),
    status: v.optional(
      v.union(
        v.literal("processing"),
        v.literal("completed"),
        v.literal("cancelled")
      )
    ),
    runModel: v.optional(runModelValidator),
    images: v.optional(v.array(v.id("_storage"))),
    // The sender, required with images: only their own uploads can be attached.
    ownerId: v.optional(v.string()),
    elements: v.optional(v.array(selectedElementValidator)),
    mode: v.optional(v.union(v.literal("plan"), v.literal("swarm"))),
  },
  returns: v.id("messages"),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const conversation = await ctx.db.get("conversations", args.conversationId);
    if (!conversation || conversation.projectId !== args.projectId) {
      throw new Error("Conversation not found");
    }

    if (args.images?.length) {
      await assertOwnedImages(ctx, args.images, {
        projectId: args.projectId,
        ownerId: args.ownerId,
      });
    }

    const messageId = await ctx.db.insert("messages", {
      conversationId: args.conversationId,
      projectId: args.projectId,
      role: args.role,
      content: args.content,
      status: args.status,
      runModel: args.runModel,
      ...(args.images?.length ? { images: args.images } : {}),
      ...(args.elements?.length ? { elements: args.elements } : {}),
      ...(args.mode ? { mode: args.mode } : {}),
    });
    if (args.role === "assistant" && args.status === "processing") {
      await recordRunStarted(ctx, args.projectId);
    }

    // Update conversation's updatedAt
    await ctx.db.patch("conversations", args.conversationId, {
      updatedAt: Date.now(),
    });

    return messageId;
  },
});

export const updateMessageContent = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    content: v.string(),
    /** Set when the content is a failure reply, so the run counts as an error (#339). */
    outcome: v.optional(v.literal("error")),
    stuck: v.optional(stuckRunValidator),
    /** Follow-up prompts parsed out of the reply (#256). */
    suggestions: v.optional(v.array(v.string())),
    /** The run completed the project's first build (#341). */
    firstBuild: v.optional(v.boolean()),
    /** A credit or token limit ended this run (ADR 0017). */
    stoppedByLimit: v.optional(v.literal(true)),
    /** The only problem is a build that could not be checked: what waits still starts (ADR 0020). */
    buildUnchecked: v.optional(v.literal(true)),
    /** What a goal's round did, when the run got to its end. */
    goalRound: v.optional(v.object({ wroteFiles: v.boolean(), verified: v.boolean(), buildFailed: v.boolean() })),
    /** Why the run ended early or badly. Only "step_limit" does more than say so: what waits then waits for the person. */
    ending: v.optional(messageEndingValidator),
  },
  // Whether a message waits for this run's end and may start now (ADR 0020).
  returns: v.boolean(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const message = await ctx.db.get("messages", args.messageId);
    if (!message) throw appError("NOT_FOUND", "Message not found");
    const botRun = await runOfMessage(ctx, message._id);
    // Nothing waits for an answer beside a run (ADR 0024).
    const queueWaits = !message.aside;
    // The first ending stands: a late reply or failure must not replace it. A
    // repeated step still hears what waits.
    if (message.status !== "processing") return queueWaits && (await queueGoesOn(ctx, message.projectId));

    if (args.stoppedByLimit) {
      // The bot's run first, so it records this reason and not its message's outcome.
      if (botRun) await finishRun(ctx, botRun, { status: "stopped", stoppedBy: "limit" });
      else if (queueWaits) await pauseQueue(ctx, message.projectId, QUEUE_PAUSES.limit);
    } else if (args.ending === "step_limit" && !botRun && queueWaits && !message.goalId) {
      // Not `stoppedByLimit`: a bot's run that used up its steps still completed. A goal's next round goes on with the work.
      await pauseQueue(ctx, message.projectId, QUEUE_PAUSES.limit);
    }

    // A run the loop guard stopped (#452) did not succeed either.
    await endRun(ctx, message, args.outcome ?? (args.stuck ? "error" : "ok"), {
      content: args.content,
      ...(args.stuck ? { stuck: args.stuck } : {}),
      // Bounded as in the schema, whatever the caller sends.
      ...(args.suggestions?.length
        ? { suggestions: args.suggestions.slice(0, 3).map((s) => s.slice(0, 100)) }
        : {}),
      ...(args.firstBuild ? { firstBuild: true } : {}),
      ...(args.ending ? { ending: args.ending } : {}),
    }, { buildUnchecked: args.buildUnchecked, stoppedByLimit: args.stoppedByLimit, goalRound: args.goalRound });
    return queueWaits && (await queueGoesOn(ctx, message.projectId));
  },
});

// Records agent activity for display. Upserts by step id so replays are no-ops.
// Only while the run is going: a late write must not reopen an ended trail.
export const upsertMessageSteps = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    steps: v.array(messageStepValidator),
    /** The model turn whose text these steps hold; its live text goes. */
    endedTurn: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const message = await ctx.db.get("messages", args.messageId);
    if (message?.status !== "processing") {
      return null;
    }

    await recordProgress(ctx, message, args.steps);
    if (args.endedTurn !== undefined) await endLiveTurn(ctx, message, args.endedTurn);
    return null;
  },
});

export const updateMessageStatus = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    status: v.union(
      v.literal("processing"),
      v.literal("completed"),
      v.literal("cancelled")
    ),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const message = await ctx.db.get("messages", args.messageId);
    if (!message) throw appError("NOT_FOUND", "Message not found");
    if (message.status === "cancelled") return;

    if (args.status !== "processing") {
      // The first ending stands: a late Stop must not hide a finished reply.
      if (message.status === "processing") {
        await endRun(ctx, message, args.status === "cancelled" ? "cancelled" : "ok");
      } else if (args.status === "cancelled") {
        // Nor may that Stop let a finished run start the next one.
        const botRun = await runOfMessage(ctx, message._id);
        if (botRun) await refuseHandoff(ctx, botRun, HANDOFF_ENDS.stopped);
        else if (!message.aside) {
          // Its next round may have left the queue already.
          if (message.goalId) await stopGoal(ctx, message.goalId, QUEUE_PAUSES.cancelled);
          await pauseQueue(ctx, message.projectId, QUEUE_PAUSES.cancelled);
        }
      }
      return;
    }
    await ctx.db.patch("messages", args.messageId, { status: "processing", completedAt: undefined });
  },
});

export const getMessageById = query({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    return await ctx.db.get("messages", args.messageId);
  },
});

export const getProcessingMessages = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    return await ctx.db
      .query("messages")
      .withIndex("by_project_status", (q) =>
        q
          .eq("projectId", args.projectId)
          .eq("status", "processing")
      )
      .take(MAX_PROCESSING_MESSAGES);
  },
});

// Used for Agent conversation context
export const getRecentMessages = query({
  args: {
    internalKey: v.string(),
    conversationId: v.id("conversations"),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const limit = Math.min(
      Math.max(Math.floor(args.limit ?? 10), 1),
      MAX_RECENT_MESSAGES
    );
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversationId_and_replacedAt", (q) =>
        q.eq("conversationId", args.conversationId).eq("replacedAt", undefined)
      )
      .order("desc")
      .take(limit);

    const reports = await reportsOf(ctx, args.conversationId);
    return await withImageUrls(ctx, messages.reverse().map((message) =>
      reports.has(message._id) ? { ...message, content: message.content + reports.get(message._id) } : message));
  },
});

// Used for Agent to update conversation title
export const updateConversationTitle = mutation({
  args: {
    internalKey: v.string(),
    conversationId: v.id("conversations"),
    title: v.string(),
  },
   handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    // Only a chat nobody has named yet.
    const untitled = await ctx.db.get("conversations", args.conversationId);
    if (untitled?.title !== DEFAULT_CONVERSATION_TITLE) return;
    await ctx.db.patch("conversations", args.conversationId, {
      title: args.title,
      updatedAt: Date.now(),
    });

    // A project still on its random name takes the first title (#288). In
    // this mutation, so a rename that landed first always wins. Cleared
    // either way, so a later conversation never renames the project.
    const conversation = await ctx.db.get("conversations", args.conversationId);
    const project = conversation && (await ctx.db.get("projects", conversation.projectId));
    if (project?.nameSource === "generated") {
      const name = projectNameFromTitle(args.title);
      await ctx.db.patch("projects", project._id, {
        ...(name ? { name, updatedAt: Date.now() } : {}),
        nameSource: undefined,
      });
    }
   },
});

// Used for Agent "ListFiles" tool
export const getProjectFiles = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const files = await ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(MAX_PROJECT_FILES);
    return withoutContent(files);
  },
});

// Snapshot of the project's files taken before an agent run (#43).
export const createProjectCheckpoint = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    messageId: v.id("messages"),
    label: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const message = await ctx.db.get("messages", args.messageId);
    if (!message || message.projectId !== args.projectId) {
      throw new Error("Message not found");
    }

    return await createCheckpoint(ctx, {
      projectId: args.projectId,
      messageId: args.messageId,
      label: requestLabel(args.label),
      byBot: (await ctx.db.get("conversations", message.conversationId))?.botId !== undefined,
    });
  },
});

// Used for Agent "ReadFiles" tool
export const getFileById = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    // The agent supplies this id, so a malformed one is a missing file, not
    // an ArgumentValidationError the caller would have to match by name.
    fileId: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const fileId = ctx.db.normalizeId("files", args.fileId);
    if (!fileId) return null;

    const file = await getProjectFile(ctx, args.projectId, fileId);
    return file && { ...file, content: await readFileContent(ctx, file) };
  },
});

// Used for Agent "UpdateFile" tool
export const updateFile = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.optional(v.id("messages")),
    projectId: v.id("projects"),
    fileId: v.id("files"),
    content: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertRunWriting(ctx, args.projectId, args.messageId);

    const file = await getProjectFile(ctx, args.projectId, args.fileId);

    if (!file) {
      throw new Error("File not found");
    }
    const locked = await lockedPath(ctx, args.projectId, file._id);
    if (locked) throw lockedError(locked);

    await writeFileContent(ctx, file, args.content);
    await markEntryChanged(ctx, args.projectId);

    return args.fileId;
  },
});

// Used for Agent "CreateFile" tool
export const createFile = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.optional(v.id("messages")),
    projectId: v.id("projects"),
    name: v.string(),
    content: v.string(),
    parentId: v.optional(v.id("files")),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertProjectOpen(ctx, args.projectId);
    await assertRunWriting(ctx, args.projectId, args.messageId);
    await assertProjectFolder(ctx, args.projectId, args.parentId);

    if (await findSibling(ctx, { ...args, type: "file" })) {
      throw new Error("File already exists");
    }
    const locked = await lockedPath(ctx, args.projectId, args.parentId, args.name);
    if (locked) throw lockedError(locked);

    const fileId = await ctx.db.insert("files", {
      projectId: args.projectId,
      name: args.name,
      type: "file",
      parentId: args.parentId,
      updatedAt: Date.now(),
    });
    await insertFileContent(ctx, fileId, args.projectId, args.content);
    await recordPackageJsonReady(ctx, args);
    await markEntryChanged(ctx, args.projectId);

    return fileId;
  },
});

// Used for Agent bulk "CreateFiles" tool
export const createFiles = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.optional(v.id("messages")),
    projectId: v.id("projects"),
    parentId: v.optional(v.id("files")),
    files: v.array(
      v.object({
        name: v.string(),
        content: v.string(),
      })
    ),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertProjectOpen(ctx, args.projectId);
    await assertRunWriting(ctx, args.projectId, args.messageId);
    await assertProjectFolder(ctx, args.projectId, args.parentId);

    const results: { name: string; fileId: string; error?: string }[] = [];
    const lockedParent = await lockedPath(ctx, args.projectId, args.parentId);

    for (const file of args.files) {
      // Reported per file, like an existing one, so the rest of a batch still lands.
      if (lockedParent) {
        results.push({
          name: file.name,
          fileId: "",
          error: lockedPathMessage(`${lockedParent}/${file.name}`),
        });
        continue;
      }
      const existing = await findSibling(ctx, {
        projectId: args.projectId,
        parentId: args.parentId,
        name: file.name,
        type: "file",
      });

      if (existing) {
        results.push({
          name: file.name,
          fileId: existing._id,
          error: "File already exists",
        });
        continue;
      }

      const fileId = await ctx.db.insert("files", {
        projectId: args.projectId,
        name: file.name,
        type: "file",
        parentId: args.parentId,
        updatedAt: Date.now(),
      });
      await insertFileContent(ctx, fileId, args.projectId, file.content);
      await recordPackageJsonReady(ctx, { ...args, name: file.name });

      results.push({ name: file.name, fileId });
    }
    if (results.some((result) => !result.error)) await markEntryChanged(ctx, args.projectId);

    return results;
  },
});

// Used for Agent "CreateFolder" tool
export const createFolder = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.optional(v.id("messages")),
    projectId: v.id("projects"),
    name: v.string(),
    parentId: v.optional(v.id("files")),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertProjectOpen(ctx, args.projectId);
    await assertRunWriting(ctx, args.projectId, args.messageId);
    await assertProjectFolder(ctx, args.projectId, args.parentId);

    if (await findSibling(ctx, { ...args, type: "folder" })) {
      throw new Error("Folder already exists");
    }
    const locked = await lockedPath(ctx, args.projectId, args.parentId, args.name);
    if (locked) throw lockedError(locked);

    const fileId = await ctx.db.insert("files", {
      projectId: args.projectId,
      name: args.name,
      type: "folder",
      parentId: args.parentId,
      updatedAt: Date.now(),
    });

    return fileId;
  },
});

// Used for Agent "RenameFile" tool
export const renameFile = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.optional(v.id("messages")),
    projectId: v.id("projects"),
    fileId: v.id("files"),
    newName: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertRunWriting(ctx, args.projectId, args.messageId);

    const file = await getProjectFile(ctx, args.projectId, args.fileId);
    if (!file) {
      throw new Error("File not found");
    }
    const locked = await lockedPathUnder(ctx, file);
    if (locked) throw lockedError(locked);

    // Check if a file with the new name already exists in the same parent folder
    if (await findSibling(ctx, { ...file, name: args.newName }, args.fileId)) {
      throw new Error(`A ${file.type} named "${args.newName}" already exists`);
    }

    await ctx.db.patch("files", args.fileId, {
      name: args.newName,
      updatedAt: Date.now(),
    });
    await markEntryChanged(ctx, args.projectId);

    return args.fileId;
  },
});

// Used for Agent "DeleteFile" tool
export const deleteFile = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.optional(v.id("messages")),
    projectId: v.id("projects"),
    fileId: v.id("files"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertRunWriting(ctx, args.projectId, args.messageId);

    const file = await getProjectFile(ctx, args.projectId, args.fileId);
    if (!file) {
      throw new Error("File not found");
    }
    const locked = await lockedPathUnder(ctx, file);
    if (locked) throw lockedError(locked);

    await deleteFileTree(ctx, file);
    await markEntryChanged(ctx, args.projectId);

    return args.fileId;
  },
});

/** Most files one repair may change. */
const MAX_HELD_CHANGES = 100;

/**
 * Adds a repair that passed its check in a sandbox (#350), whole or not at all. `base` is a file's
 * text when the repair began, `content` its new text, null for no file. Returns the path of a file
 * that is no longer as the repair found it, and then writes nothing; null when all of it is in,
 * also when a retried step finds its own changes there.
 */
export const applyHeldRepair = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    messageId: v.optional(v.id("messages")),
    changes: v.array(v.object({
      path: v.string(),
      base: v.union(v.string(), v.null()),
      content: v.union(v.string(), v.null()),
    })),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { internalKey, projectId, messageId, changes }) => {
    validateInternalKey(internalKey);
    await assertProjectOpen(ctx, projectId);
    await assertRunWriting(ctx, projectId, messageId);
    if (changes.length > MAX_HELD_CHANGES) throw appError("LIMIT_EXCEEDED", "This repair changes too many files");

    const find = async (path: string) => {
      const names = path.split("/");
      const name = names.pop()!;
      let parentId: Id<"files"> | undefined;
      for (const [depth, folder] of names.entries()) {
        const found = await findSibling(ctx, { projectId, parentId, name: folder, type: "folder" });
        // `missing`: the folders to make for it.
        if (!found) return { parentId, missing: names.slice(depth), name, file: null };
        parentId = found._id;
      }
      return { parentId, missing: [], name, file: await findSibling(ctx, { projectId, parentId, name, type: "file" }) };
    };

    for (const { path, base, content } of changes) {
      if (normalizePath(path) !== path || isSecretPath(path)) throw appError("INVALID_ARGUMENT", "Invalid file path");
      const { file, parentId, missing, name } = await find(path);
      const locked = await lockedPath(ctx, projectId, file?._id ?? parentId, file ? undefined : [...missing, name].join("/"));
      if (locked) return path;
      // A file can't hold a folder, nor a folder take the place of a file.
      if (!file && (await findSibling(ctx, { projectId, parentId, name: missing[0] ?? name, type: missing.length > 0 ? "file" : "folder" }))) return path;
      const now = file ? await readFileContent(ctx, file) : null;
      if (now !== base && now !== content) return path;
    }

    // Root files last, as in writeFiles: a preview starts once package.json is there (#254).
    for (const { path, content } of [...changes].sort((a, b) => Number(!a.path.includes("/")) - Number(!b.path.includes("/")))) {
      const { file, missing, name, ...place } = await find(path);
      if (file) {
        if (content === null) await deleteFileTree(ctx, file);
        else if ((await readFileContent(ctx, file)) !== content) await writeFileContent(ctx, file, content);
        continue;
      }
      if (content === null) continue;
      let { parentId } = place;
      const updatedAt = Date.now();
      for (const folder of missing) parentId = await ctx.db.insert("files", { projectId, parentId, name: folder, type: "folder", updatedAt });
      const fileId = await ctx.db.insert("files", { projectId, parentId, name, type: "file", updatedAt });
      await insertFileContent(ctx, fileId, projectId, content);
      await recordPackageJsonReady(ctx, { projectId, parentId, name });
    }
    await markEntryChanged(ctx, projectId);
    return null;
  },
});

/**
 * Deletes one batch of the project's files. Callers repeat it until `done`, so
 * a project of any size stays inside one transaction's limits (#212).
 */
export const cleanup = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  returns: v.object({ deleted: v.number(), done: v.boolean() }),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    // Content rows first, so none is left without its file.
    const { rows: contents } = await readBatch(ctx.db
      .query("fileContents")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId)));
    if (await deleteRows(ctx, "fileContents", contents)) {
      return { deleted: contents.length, done: false };
    }

    const { rows: files, more } = await readBatch(ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId)));

    await deleteRows(ctx, "files", files);
    await releaseBlobs(ctx, files.map((file) => file.storageId));

    return { deleted: files.length, done: !more };
  },
});

export const generateUploadUrl = mutation({
  args: {
    internalKey: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return await ctx.storage.generateUploadUrl();
  },
});

/** Deletes an uploaded blob that no row holds yet. A claimed blob is left alone. */
export const releaseUpload = mutation({
  args: {
    internalKey: v.string(),
    storageId: v.id("_storage"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await releaseStorageIfUnreferenced(ctx, args.storageId);
    return null;
  },
});

/** The reply's task checklist (#257). Only while it runs, so a late write can't change a stopped or replaced one. */
export const setRunTodos = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), todos: v.array(todoValidator) },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId, todos }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (message?.role !== "assistant" || message.status !== "processing" || message.replacedAt !== undefined) return false;
    await ctx.db.patch("messages", messageId, { todos: clampTodos(todos) });
    return true;
  },
});

/**
 * Shows a picture the agent took of the app under its running reply. False when
 * the reply can't take one; the caller then releases the upload.
 */
export const addRunPicture = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), storageId: v.id("_storage") },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId, storageId }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    const project = message && (await ctx.db.get("projects", message.projectId));
    const images = message?.images ?? [];
    if (!project || message.role !== "assistant" || message.status !== "processing" || images.length >= MAX_CHAT_IMAGES) return false;
    const file = await getUnclaimedStorage(ctx, storageId);
    if (!isChatImageType(file.contentType) || file.size > MAX_CHAT_IMAGE_BYTES) return false;
    await ctx.db.insert("chatImages", { storageId, projectId: project._id, ownerId: project.ownerId });
    await ctx.db.patch("messages", messageId, { images: [...images, storageId] });
    return true;
  },
});

export const createBinaryFile = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.optional(v.id("messages")),
    projectId: v.id("projects"),
    name: v.string(),
    storageId: v.id("_storage"),
    parentId: v.optional(v.id("files")),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertProjectOpen(ctx, args.projectId);
    await assertRunWriting(ctx, args.projectId, args.messageId);
    await assertProjectFolder(ctx, args.projectId, args.parentId);
    await getUnclaimedStorage(ctx, args.storageId);

    if (await findSibling(ctx, { ...args, type: "file" })) {
      throw new Error("File already exists");
    }
    const locked = await lockedPath(ctx, args.projectId, args.parentId, args.name);
    if (locked) throw lockedError(locked);

    const fileId = await ctx.db.insert("files", {
      projectId: args.projectId,
      name: args.name,
      type: "file",
      storageId: args.storageId,
      parentId: args.parentId,
      updatedAt: Date.now(),
    });
    await markEntryChanged(ctx, args.projectId);

    return fileId;
  },
});

export const updateImportStatus = mutation({
  args: {
    importInfo: v.optional(importInfoValidator),
    internalKey: v.string(),
    projectId: v.id("projects"),
    status: v.optional(
      v.union(
        v.literal("importing"),
        v.literal("completed"),
        v.literal("failed")
      )
    ),
    error: v.optional(v.string()),
  },
  // "refused": the import already ended as a dispatch failure, so nothing was written.
  returns: v.union(v.null(), v.literal("refused")),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const project = await ctx.db.get("projects", args.projectId);
    if (!project) throw appError("NOT_FOUND", "Project not found");
    if (project.deletingAt) return null; // deleting: a late status write must not fail the import
    // A lost reply or the stuck-import check already ended this as a dispatch failure.
    if (
      project.importStatus === "failed" &&
      project.importError === IMPORT_DISPATCH_FAILED
    ) {
      return "refused" as const;
    }
    if (args.importInfo && (
      args.importInfo.envVarNames.length > MAX_ENV_VARS ||
      (args.importInfo.skippedFiles?.length ?? 0) > MAX_SKIPPED_FILES_LISTED ||
      args.importInfo.envVarNames.some((key) => !isValidEnvKey(key) || key.length > MAX_ENV_KEY_LENGTH)
    )) {
      throw appError("INVALID_ARGUMENT", "Invalid import details");
    }

    const importInfo = args.importInfo && {
      ...args.importInfo,
      ...(args.importInfo.skippedFiles && {
        skippedFiles: args.importInfo.skippedFiles.map((path) => path.slice(0, MAX_SKIPPED_FILE_PATH_LENGTH)),
      }),
    };

    await ctx.db.patch("projects", args.projectId, {
      ...(importInfo ? {
        importInfo,
        ...(!project.instructions && importInfo.source ? {
          instructions: "Imported from another builder. Keep the existing hosted backend and its data in place; configure its environment variables rather than migrating it.",
        } : {}),
      } : {}),
      importStatus: args.status,
      importError: args.error?.slice(0, MAX_IMPORT_ERROR_LENGTH),
      updatedAt: Date.now(),
    });
    // What was sent during the import (ADR 0020): the job starts it, or it waits for the user.
    if (args.status === "completed") await queueGoesOn(ctx, args.projectId);
    if (args.status === "failed") await pauseForFailedImport(ctx, args.projectId, args.error);
    return null;
  },
});

export const updateExportStatus = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    status: v.optional(
      v.union(
        v.literal("exporting"),
        v.literal("completed"),
        v.literal("failed"),
        v.literal("cancelled")
      )
    ),
    repoUrl: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    await ctx.db.patch("projects", args.projectId, {
      exportStatus: args.status,
      exportRepoUrl: args.repoUrl,
      exportError: args.error,
      // A cancel or a new sync ends a running pull's right to write (#343).
      activePullCheckpointId: undefined,
      updatedAt: Date.now(),
    });
    if (args.status === "completed") {
      await recordProjectEvent(
        ctx,
        args.projectId,
        { name: "first_publish_or_export", props: { kind: "export" } },
        { once: true },
      );
    }
  },
});

/**
 * Links the project to its GitHub repo or moves its sync point (#343). With
 * `expected`, only while the stored state is still the one the caller read.
 */
export const setGithubSync = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    githubSync: githubSyncValidator,
    expected: v.optional(githubSyncValidator),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    if (args.expected) {
      const project = await ctx.db.get("projects", args.projectId);
      if (compareValues(project?.githubSync, args.expected) !== 0) {
        throw appError("CONFLICT", "The project was synced meanwhile. Try again.");
      }
    }
    await ctx.db.patch("projects", args.projectId, { githubSync: args.githubSync });
  },
});

/**
 * What a GitHub push commits (#343): the agent runs since the last sync, each
 * with its prompt, its summary and the checkpoint taken just before it.
 */
export const getGithubPushPlan = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const project = await ctx.db.get("projects", args.projectId);
    if (!project?.githubSync) return null;

    const { runs, more } = await runsSince(ctx, project._id, syncedAt(project.githubSync));
    return {
      githubSync: project.githubSync,
      // The next sync point, on Convex's clock like `_creationTime`. A cached
      // result is still right: a newer run would have invalidated it.
      planAt: Date.now(),
      more,
      // Older checkpoints can have its folder under another name (ADR 0022).
      folderRepo: project.folderRepo !== undefined,
      runs: (await Promise.all(
        runs.map(async (run) => {
          const checkpoint = await ctx.db
            .query("checkpoints")
            .withIndex("by_message", (q) => q.eq("messageId", run._id))
            .first();
          // A bot that can only read has no checkpoint and changed nothing: there is nothing to commit.
          if (!checkpoint && runWrittenPaths(run.steps ?? []).length === 0
            && (await ctx.db.get("conversations", run.conversationId))?.botId) return [];
          return {
            messageId: run._id,
            createdAt: run._creationTime,
            prompt: checkpoint?.label ?? "",
            summary: run.content,
            // What the server reads the run's build check from, for pull request text.
            status: run.status,
            mode: run.mode,
            stuck: run.stuck,
            steps: run.steps?.filter((step) => step.kind === "tool"),
            checkpointId: checkpoint?._id ?? null,
          };
        }),
      )).flat(),
    };
  },
});

/** A checkpoint's files with their paths, binary ones with a download URL. */
export const getCheckpointFilesWithUrls = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    checkpointId: v.id("checkpoints"),
  },
  returns: v.array(v.object({
    path: v.string(), type: v.union(v.literal("file"), v.literal("folder")),
    content: v.optional(v.string()), storageId: v.optional(v.id("_storage")),
    storageUrl: v.union(v.string(), v.null()),
  })),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const checkpoint = await ctx.db.get("checkpoints", args.checkpointId);
    if (!checkpoint || checkpoint.projectId !== args.projectId) {
      throw appError("NOT_FOUND", "Checkpoint not found");
    }
    const rows = await ctx.db
      .query("checkpointFiles")
      .withIndex("by_checkpoint_and_path", (q) => q.eq("checkpointId", checkpoint._id))
      .take(MAX_CHECKPOINT_FILES + 1);
    if (rows.length > MAX_CHECKPOINT_FILES) throw appError("LIMIT_EXCEEDED", "Checkpoint too large to transfer");
    // A second repository's files never go to the project's own one (ADR 0022).
    const link = (await ctx.db.get("projects", args.projectId))?.folderRepo;
    const files = link
      ? await ctx.db.query("files").withIndex("by_project", (q) => q.eq("projectId", args.projectId)).take(MAX_PROJECT_FILES)
      : [];
    const folder = link && folderRepoPath(files, link);
    return await Promise.all(
      withoutPrivateFiles(folder ? rows.filter(({ path }) => !isInside(path, folder)) : rows).map(async ({ path, type, content, storageId }) => ({
        path,
        type,
        content,
        storageId,
        storageUrl: storageId ? await ctx.storage.getUrl(storageId) : null,
      })),
    );
  },
});

// Raw credential-scan input only: never feed exports, copies or builds from this query.
export const getProjectFilesWithUrls = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const files = await ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(MAX_PROJECT_FILES);

    return await Promise.all(
      (await withContents(ctx, args.projectId, files)).map(async (file) => {
        if (file.storageId) {
          const url = await ctx.storage.getUrl(file.storageId);
          return { ...file, storageUrl: url };
        }
        return { ...file, storageUrl: null };
      })
    );
  },
});

/** `getProjectFilesWithUrls` in parts, for a project with too much text for one query. The same limit on its use. */
export const getProjectFilesPart = query({
  args: { internalKey: v.string(), projectId: v.id("projects"), cursor: v.union(v.string(), v.null()) },
  returns: filesPartValidator,
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const files = await ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(MAX_PROJECT_FILES);
    return await filesPart(ctx, args.projectId, files, args.cursor);
  },
});

const insertImportingProject = async (
  ctx: MutationCtx,
  { name, ownerId }: { name: string; ownerId: string },
) => {
  const projectId = await ctx.db.insert("projects", {
    name,
    ownerId,
    updatedAt: Date.now(),
    importStatus: "importing",
  });
  await countProjectBuilt(ctx);
  await recordProjectEvent(ctx, projectId, {
    name: "project_created",
    props: { source: "import" },
  });
  return projectId;
};

/** Kept for app versions released before `createImportProject`. */
export const createProject = mutation({
  args: {
    internalKey: v.string(),
    name: v.string(),
    ownerId: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return await insertImportingProject(ctx, args);
  },
});

/**
 * Creates the project and schedules the check that ends it if its import is
 * never dispatched. Convex may be unreachable from the route after send
 * throws, so the check is scheduled here; `confirmImportDispatch` cancels it.
 */
export const createImportProject = mutation({
  args: {
    internalKey: v.string(),
    name: v.string(),
    ownerId: v.string(),
  },
  returns: v.object({
    projectId: v.id("projects"),
    dispatchCheckId: v.id("_scheduled_functions"),
  }),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const projectId = await insertImportingProject(ctx, args);
    // Annotated: the reference to `internal` makes the inferred type circular.
    const dispatchCheckId: Id<"_scheduled_functions"> = await ctx.scheduler.runAfter(
      IMPORT_STUCK_CHECK_MS,
      internal.projects.failUnstartedImport,
      { projectId },
    );
    return { projectId, dispatchCheckId };
  },
});

export const createProjectWithConversation = mutation({
  args: {
    internalKey: v.string(),
    projectName: v.string(),
    conversationTitle: v.string(),
    ownerId: v.string(),
    source: projectSourceValidator,
    firstBuildPending: v.optional(v.boolean()),
    nameSource: v.optional(v.literal("generated")),
    designKit: v.optional(v.string()),
    styleWorld: v.optional(styleWorldValidator),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const now = Date.now();

    const projectId = await ctx.db.insert("projects", {
      name: args.projectName,
      ownerId: args.ownerId,
      updatedAt: now,
      ...(args.firstBuildPending ? { firstBuildPending: true } : {}),
      ...(args.nameSource ? { nameSource: args.nameSource } : {}),
      ...(args.designKit ? { designKit: args.designKit } : {}),
      ...(args.styleWorld ? { styleWorld: args.styleWorld } : {}),
    });
    await countProjectBuilt(ctx);
    await recordProjectEvent(ctx, projectId, {
      name: "project_created",
      props: { source: args.source },
    });

    const conversationId = await ctx.db.insert("conversations", {
      projectId,
      title: args.conversationTitle,
      updatedAt: now,
    });

    return { projectId, conversationId };
  },
});

/**
 * A project's activation events (#339), names and times only, for the e2e
 * spec: `activationEvents:report` only gives totals.
 */
export const getActivationEvents = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  returns: v.array(v.object({ name: v.string(), at: v.number() })),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);

    const events = await ctx.db
      .query("activationEvents")
      .withIndex("by_projectId_and_name_and_at", (q) => q.eq("projectId", projectId))
      .take(MAX_ACTIVATION_EVENTS);
    return events.map(({ name, at }) => ({ name, at }));
  },
});


// ─────────────────────────────────────────────────────────────────────────────
// Integrations
//
// These are called from Next.js route handlers and Inngest steps, which hold the
// KEK and can seal/unseal credentials. Convex only ever stores and returns the
// sealed form.
//
// ## Why owner scoping still matters behind internalKey
//
// `internalKey` authenticates "this is our own server", not "this request is on
// behalf of user X". Without an explicit owner check, a bug that passed the wrong
// projectId would hand one tenant's credentials to another tenant's agent run.
// `getProjectMcpConnections` therefore refuses any link whose credential owner
// differs from the project owner, so internalKey is not a master key over every
// user's tokens.
// ─────────────────────────────────────────────────────────────────────────────

const sealedFields = {
  kekProvider: v.string(),
  kekKeyId: v.string(),
  wrappedDek: v.string(),
  ciphertext: v.string(),
  iv: v.string(),
  authTag: v.string(),
} as const;

export const createUserConnection = mutation({
  args: {
    internalKey: v.string(),
    userId: v.string(),
    projectId: v.optional(v.id("projects")),
    providerId: v.string(),
    label: v.string(),
    authMode: v.union(v.literal("oauth"), v.literal("api_key"), v.literal("none")),
    serverUrl: v.string(),
    credentialRef: v.string(),
    maskedPreview: v.string(),
    scopes: v.array(v.string()),
    tokenExpiresAt: v.optional(v.number()),
    oauthClientId: v.optional(v.string()),
    authServerUrl: v.optional(v.string()),
    ...sealedFields,
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    if (args.projectId) {
      const project = await ctx.db.get("projects", args.projectId);
      if (!project || project.ownerId !== args.userId) {
        throw appError("NOT_FOUND", "Project not found or owned by another user");
      }
    }

    // Sign-in always sends the service's name, so a second account would look like the first.
    const siblings = await ctx.db
      .query("userConnections")
      .withIndex("by_user_and_provider", (q) => q.eq("userId", args.userId).eq("providerId", args.providerId))
      .take(MAX_USER_CONNECTIONS);
    const taken = new Set(siblings.map((sibling) => sibling.label));
    let label = args.label;
    for (let n = 2; taken.has(label); n++) {
      // The reconnect form refuses a label over 80 characters.
      label = `${args.label.slice(0, 80 - ` ${n}`.length)} ${n}`;
    }

    const now = Date.now();

    const connectionId = await ctx.db.insert("userConnections", {
      userId: args.userId,
      providerId: args.providerId,
      label,
      authMode: args.authMode,
      serverUrl: args.serverUrl,
      status: "active" as const,
      credentialRef: args.credentialRef,
      kekProvider: args.kekProvider,
      kekKeyId: args.kekKeyId,
      wrappedDek: args.wrappedDek,
      ciphertext: args.ciphertext,
      iv: args.iv,
      authTag: args.authTag,
      maskedPreview: args.maskedPreview,
      scopes: args.scopes,
      tokenExpiresAt: args.tokenExpiresAt,
      oauthClientId: args.oauthClientId,
      authServerUrl: args.authServerUrl,
      createdAt: now,
      updatedAt: now,
    });

    if (!args.projectId) return { connectionId };

    const projectConnectionId = await ctx.db.insert("projectConnections", {
      projectId: args.projectId,
      userConnectionId: connectionId,
      ownerId: args.userId,
      enabled: true,
      readOnly: true,
      providerScope: {},
      writeApproved: false,
      createdAt: now,
      updatedAt: now,
    });

    return { connectionId, projectConnectionId };
  },
});

/** Metadata needed to replace a credential, never its sealed payload. */
const reconnectArgs = {
  internalKey: v.string(),
  userId: v.string(),
  connectionId: v.string(),
  providerId: v.string(),
  authMode: v.union(v.literal("oauth"), v.literal("api_key"), v.literal("none")),
};

async function reconnectConnection(
  ctx: QueryCtx,
  args: {
    userId: string;
    connectionId: string;
    providerId: string;
    authMode: "oauth" | "api_key" | "none";
  },
) {
  const id = ctx.db.normalizeId("userConnections", args.connectionId);
  const connection = id ? await ctx.db.get("userConnections", id) : null;
  return connection?.userId === args.userId &&
    connection.providerId === args.providerId &&
    connection.authMode === args.authMode
    ? connection
    : null;
}

export const getConnectionForReconnect = query({
  args: reconnectArgs,
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("userConnections"),
      credentialRef: v.string(),
      serverUrl: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const connection = await reconnectConnection(ctx, args);
    return connection
      ? {
          _id: connection._id,
          credentialRef: connection.credentialRef,
          serverUrl: connection.serverUrl,
        }
      : null;
  },
});

export const updateUserConnectionCredential = mutation({
  args: {
    ...reconnectArgs,
    ...sealedFields,
    // Stored from the same endpoint and grant the new credential came from.
    // Optional so a web build from before these args keeps working mid-rollout.
    serverUrl: v.optional(v.string()),
    scopes: v.optional(v.array(v.string())),
    maskedPreview: v.string(),
    tokenExpiresAt: v.optional(v.number()),
    oauthClientId: v.optional(v.string()),
    authServerUrl: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const connection = await reconnectConnection(ctx, args);
    if (!connection) throw appError("NOT_FOUND", "Connection not found");
    await ctx.db.patch("userConnections", connection._id, {
      kekProvider: args.kekProvider,
      kekKeyId: args.kekKeyId,
      wrappedDek: args.wrappedDek,
      ciphertext: args.ciphertext,
      iv: args.iv,
      authTag: args.authTag,
      ...(args.serverUrl !== undefined && { serverUrl: args.serverUrl }),
      ...(args.scopes !== undefined && { scopes: args.scopes }),
      maskedPreview: args.maskedPreview,
      tokenExpiresAt: args.tokenExpiresAt,
      oauthClientId: args.oauthClientId,
      authServerUrl: args.authServerUrl,
      status: "active",
      statusMessage: undefined,
      // A refresh started before reconnect must not overwrite the new credential.
      refreshLeaseId: undefined,
      refreshLeaseExpiresAt: undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/**
 * The connection when it belongs to `projectId`'s owner, else `null`. Agent runs
 * act for a project, so they may only touch that owner's credentials (#239).
 */
const projectOwnerConnectionOrNull = async (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  connectionId: Id<"userConnections">,
) => {
  const project = await ctx.db.get("projects", projectId);
  const connection = await ctx.db.get("userConnections", connectionId);
  return project && connection?.userId === project.ownerId ? connection : null;
};

export const updateUserConnectionStatus = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    connectionId: v.id("userConnections"),
    status: v.union(
      v.literal("active"),
      v.literal("needs_reauth"),
      v.literal("revoked"),
      v.literal("error"),
    ),
    statusMessage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    if (!(await projectOwnerConnectionOrNull(ctx, args.projectId, args.connectionId))) {
      throw appError("NOT_FOUND", "Connection not found");
    }

    await ctx.db.patch("userConnections", args.connectionId, {
      status: args.status,
      statusMessage: args.statusMessage,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Claim the right to refresh one OAuth credential.
 *
 * Refresh tokens may rotate. Without a database-backed lease, two agent runs
 * can exchange the same token concurrently and the loser can invalidate an
 * otherwise healthy connection. Convex serializes this mutation, so exactly one
 * caller receives the lease.
 */
export const claimUserConnectionRefresh = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    connectionId: v.id("userConnections"),
    leaseId: v.string(),
    refreshSkewMs: v.number(),
    leaseDurationMs: v.number(),
  },
  returns: v.union(
    v.literal("acquired"),
    v.literal("busy"),
    v.literal("not_needed"),
    v.literal("missing"),
  ),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const connection = await projectOwnerConnectionOrNull(
      ctx,
      args.projectId,
      args.connectionId,
    );
    if (!connection) return "missing" as const;

    const now = Date.now();
    const needsRefresh =
      connection.authMode === "oauth" &&
      typeof connection.tokenExpiresAt === "number" &&
      connection.tokenExpiresAt - args.refreshSkewMs <= now;

    if (!needsRefresh) return "not_needed" as const;

    if (
      connection.refreshLeaseId &&
      connection.refreshLeaseExpiresAt &&
      connection.refreshLeaseExpiresAt > now
    ) {
      return "busy" as const;
    }

    await ctx.db.patch("userConnections", args.connectionId, {
      refreshLeaseId: args.leaseId,
      refreshLeaseExpiresAt: now + args.leaseDurationMs,
    });

    return "acquired" as const;
  },
});

/** Commit a refreshed sealed OAuth bundle only when the caller owns the lease. */
export const completeUserConnectionRefresh = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    connectionId: v.id("userConnections"),
    leaseId: v.string(),
    maskedPreview: v.string(),
    scopes: v.array(v.string()),
    tokenExpiresAt: v.union(v.number(), v.null()),
    ...sealedFields,
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const connection = await projectOwnerConnectionOrNull(
      ctx,
      args.projectId,
      args.connectionId,
    );
    if (!connection || connection.refreshLeaseId !== args.leaseId) return false;

    await ctx.db.patch("userConnections", args.connectionId, {
      kekProvider: args.kekProvider,
      kekKeyId: args.kekKeyId,
      wrappedDek: args.wrappedDek,
      ciphertext: args.ciphertext,
      iv: args.iv,
      authTag: args.authTag,
      maskedPreview: args.maskedPreview,
      scopes: args.scopes,
      tokenExpiresAt: args.tokenExpiresAt ?? undefined,
      status: "active" as const,
      statusMessage: undefined,
      refreshLeaseId: undefined,
      refreshLeaseExpiresAt: undefined,
      updatedAt: Date.now(),
    });

    return true;
  },
});

/** Release a refresh lease and expose only a non-sensitive connection state. */
export const failUserConnectionRefresh = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    connectionId: v.id("userConnections"),
    leaseId: v.string(),
    reauthRequired: v.boolean(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const connection = await projectOwnerConnectionOrNull(
      ctx,
      args.projectId,
      args.connectionId,
    );
    if (!connection || connection.refreshLeaseId !== args.leaseId) return false;

    await ctx.db.patch("userConnections", args.connectionId, {
      status: args.reauthRequired ? "needs_reauth" : "active",
      statusMessage: args.reauthRequired
        ? "OAuth authorization expired. Reconnect this integration."
        : "OAuth refresh temporarily failed. It will be retried automatically.",
      refreshLeaseId: undefined,
      refreshLeaseExpiresAt: undefined,
      updatedAt: Date.now(),
    });

    return true;
  },
});

/**
 * Every enabled MCP connection for a project, with sealed credentials attached.
 *
 * This is the agent's entry point for resolving which MCP servers a run may talk
 * to. Links whose credential belongs to someone other than the project owner are
 * skipped rather than returned — see the owner-scoping note above.
 */
export const getProjectMcpConnections = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const project = await ctx.db.get("projects", args.projectId);
    if (!project) {
      throw new Error("Project not found");
    }

    const links = await ctx.db
      .query("projectConnections")
      .withIndex("by_project_and_enabled", (q) =>
        q.eq("projectId", args.projectId).eq("enabled", true),
      )
      .take(MAX_PROJECT_CONNECTIONS);

    const resolved = [];
    const perProvider = new Map<string, number>();

    for (const link of links) {
      const connection = await ctx.db.get(
        "userConnections",
        link.userConnectionId,
      );
      if (!connection) continue;

      // Which of the project's connections to this provider it is. Counted before
      // any is skipped, so one that needs a new sign-in doesn't renumber the others.
      const nth = (perProvider.get(connection.providerId) ?? 0) + 1;
      perProvider.set(connection.providerId, nth);

      // Cross-tenant guard. Reaching this branch means a bug elsewhere, so it is
      // worth the log line: silently skipping would hide the defect.
      if (connection.userId !== project.ownerId) {
        console.warn(
          `[system] skipping projectConnection ${link._id}: credential owner ` +
            `does not match project owner`,
        );
        continue;
      }

      // A revoked or expired-auth credential cannot produce a working session.
      // Skipping here means the agent simply lacks those tools, rather than
      // failing the whole run on one bad connection.
      if (connection.status !== "active") continue;

      resolved.push({ link, connection, nth });
    }

    return resolved;
  },
});

/** Persist a discovered tool baseline for drift detection. */
export const setProjectConnectionToolBaseline = mutation({
  args: {
    internalKey: v.string(),
    projectConnectionId: v.id("projectConnections"),
    toolBaseline: v.array(v.object({ name: v.string(), digest: v.string() })),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    await ctx.db.patch("projectConnections", args.projectConnectionId, {
      toolBaseline: args.toolBaseline,
      toolBaselineAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

// ─── Environment variables ───

/**
 * Every variable for a project, including sealed secret payloads.
 *
 * `internalKey` only. This is the counterpart to `envVars.listPublicEnvVars`:
 * the client-callable query cannot return secrets, and this one is never reachable
 * from a browser. Keeping them as separate functions is what makes the boundary
 * structural rather than a matter of passing the right flag.
 */
export const getEnvVarsForSandbox = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    return await ctx.db
      .query("projectEnvVars")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(MAX_ENV_VARS);
  },
});

/** Create or replace a sealed secret variable. */
export const setSecretEnvVar = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    ownerId: v.string(),
    key: v.string(),
    secretRef: v.string(),
    maskedPreview: v.string(),
    source: v.union(v.literal("manual"), v.literal("integration")),
    sourceConnectionId: v.optional(v.id("userConnections")),
    ...sealedFields,
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    // The row's ownerId decides who may delete it later (`envVars.deleteEnvVar`),
    // so it must be the project's real owner (#211).
    if (!(await ownedProjectOrNull(ctx, args.projectId, args.ownerId))) {
      throw appError("NOT_FOUND", "Project not found");
    }

    if (
      args.sourceConnectionId &&
      !(await projectOwnerConnectionOrNull(ctx, args.projectId, args.sourceConnectionId))
    ) {
      throw appError("NOT_FOUND", "Connection not found");
    }

    const existing = await ctx.db
      .query("projectEnvVars")
      .withIndex("by_project_and_key", (q) =>
        q.eq("projectId", args.projectId).eq("key", args.key),
      )
      .first();

    const now = Date.now();
    await bumpEnvGeneration(ctx, args.projectId);

    const sealed = {
      visibility: "secret" as const,
      secretRef: args.secretRef,
      kekProvider: args.kekProvider,
      kekKeyId: args.kekKeyId,
      wrappedDek: args.wrappedDek,
      ciphertext: args.ciphertext,
      iv: args.iv,
      authTag: args.authTag,
      maskedPreview: args.maskedPreview,
      source: args.source,
      sourceConnectionId: args.sourceConnectionId,
      updatedAt: now,
    };

    if (existing) {
      await ctx.db.patch("projectEnvVars", existing._id, {
        ...sealed,
        // Drop any plaintext left from when this key was public, so the row does
        // not carry two competing values.
        plainValue: undefined,
      });
      return existing._id;
    }

    return await ctx.db.insert("projectEnvVars", {
      projectId: args.projectId,
      ownerId: args.ownerId,
      key: args.key,
      ...sealed,
    });
  },
});

// ─── OAuth flow state ───

export const createOauthFlowState = mutation({
  args: {
    internalKey: v.string(),
    state: v.string(),
    userId: v.string(),
    projectId: v.optional(v.id("projects")),
    providerId: v.string(),
    serverUrl: v.string(),
    redirectUri: v.string(),
    oauthClientId: v.optional(v.string()),
    authServerUrl: v.string(),
    issuer: v.optional(v.string()),
    expiresAt: v.number(),
    ...sealedFields,
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    if (args.projectId) {
      const project = await ctx.db.get("projects", args.projectId);
      if (!project || project.ownerId !== args.userId) {
        throw appError("NOT_FOUND", "Project not found or owned by another user");
      }
    }

    return await ctx.db.insert("oauthFlowStates", {
      state: args.state,
      userId: args.userId,
      projectId: args.projectId,
      providerId: args.providerId,
      serverUrl: args.serverUrl,
      redirectUri: args.redirectUri,
      kekProvider: args.kekProvider,
      kekKeyId: args.kekKeyId,
      wrappedDek: args.wrappedDek,
      ciphertext: args.ciphertext,
      iv: args.iv,
      authTag: args.authTag,
      oauthClientId: args.oauthClientId,
      authServerUrl: args.authServerUrl,
      issuer: args.issuer,
      createdAt: Date.now(),
      expiresAt: args.expiresAt,
    });
  },
});

export const getOauthFlowState = query({
  args: {
    internalKey: v.string(),
    state: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    return await ctx.db
      .query("oauthFlowStates")
      .withIndex("by_state", (q) => q.eq("state", args.state))
      .first();
  },
});

/**
 * Delete a flow state, called immediately after a callback is consumed.
 *
 * Single-use is what prevents an intercepted authorization code from being
 * replayed against the same PKCE verifier.
 */
export const deleteOauthFlowState = mutation({
  args: {
    internalKey: v.string(),
    stateId: v.id("oauthFlowStates"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await ctx.db.delete("oauthFlowStates", args.stateId);
  },
});

// ─── Approvals & audit ───

export const createMcpApproval = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    messageId: v.optional(v.id("messages")),
    projectConnectionId: v.id("projectConnections"),
    providerId: v.string(),
    toolName: v.string(),
    argsPreview: v.string(),
    expiresAt: v.number(),
    mcpInvocationId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    // The prompt goes to whoever owns the project, read here rather than taken
    // from the caller, and only for a link of that project (#239).
    const project = await ctx.db.get("projects", args.projectId);
    const link = await ctx.db.get("projectConnections", args.projectConnectionId);
    if (!project || link?.projectId !== args.projectId) {
      throw new Error("Project connection not found");
    }

    // Idempotent on the invocation id.
    //
    // The caller already creates this row inside a memoized workflow step, so a
    // second insert normally cannot happen. This covers the case that memoization
    // cannot: a request killed after the insert but before the step result was
    // checkpointed, which on retry would otherwise leave the user with a second
    // approval prompt for one action.
    //
    // Scoped to one project and run.
    if (args.mcpInvocationId && args.messageId) {
      const rows = await ctx.db
        .query("mcpApprovals")
        .withIndex("by_invocation", (q) =>
          q.eq("mcpInvocationId", args.mcpInvocationId),
        )
        // The caller puts the run in the id, so one row.
        .collect();
      const existing = rows.find(
        (row) => row.projectId === args.projectId && row.messageId === args.messageId,
      );

      if (existing) return existing._id;
    }

    // Only a run that is still going can ask. Asking shows it is alive: it writes
    // nothing while it waits, and two waits outlast the lost-run limit.
    if (args.messageId) {
      const message = await ctx.db.get("messages", args.messageId);
      if (!message || message.projectId !== args.projectId || message.status !== "processing") {
        throw appError("CONFLICT", "This run has ended");
      }
      await recordProgress(ctx, message, [turnHeartbeat(Date.now())]);
    }

    await scheduleAlert(ctx, args.projectId, "needsYou", args.expiresAt);
    return await ctx.db.insert("mcpApprovals", {
      projectId: args.projectId,
      ownerId: project.ownerId,
      messageId: args.messageId,
      projectConnectionId: args.projectConnectionId,
      providerId: args.providerId,
      toolName: args.toolName,
      argsPreview: args.argsPreview,
      status: "pending" as const,
      createdAt: Date.now(),
      expiresAt: args.expiresAt,
      mcpInvocationId: args.mcpInvocationId,
    });
  },
});

/**
 * Take the single-use claim on an approved action.
 *
 * Returns true to the first caller and false to every later one. Convex mutations
 * are serializable transactions, so the read and the patch cannot interleave with
 * a competing claim — which is what makes this a safe guard against a mutating MCP
 * call being reissued when its workflow step is retried after losing its result.
 *
 * Failing closed is deliberate: a row that is missing, unapproved or already
 * consumed all return false, because none of those states establish that it is
 * safe to send a migration again. So does a run that has ended: its reply is
 * read in this transaction, so a Stop lands either before the claim or after it.
 */
export const claimMcpApproval = mutation({
  args: {
    internalKey: v.string(),
    approvalId: v.id("mcpApprovals"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const approval = await ctx.db.get("mcpApprovals", args.approvalId);
    if (!approval) return false;
    if (approval.status !== "approved") return false;
    if (approval.consumedAt !== undefined) return false;
    const message = approval.messageId ? await ctx.db.get("messages", approval.messageId) : null;
    if (message?.status !== "processing") return false;

    await ctx.db.patch("mcpApprovals", args.approvalId, {
      consumedAt: Date.now(),
    });

    return true;
  },
});

/** Read one approval. Polled by the agent from inside a durable step. */
export const getMcpApproval = query({
  args: {
    internalKey: v.string(),
    approvalId: v.id("mcpApprovals"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return await ctx.db.get("mcpApprovals", args.approvalId);
  },
});

export const expireMcpApproval = mutation({
  args: {
    internalKey: v.string(),
    approvalId: v.id("mcpApprovals"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const approval = await ctx.db.get("mcpApprovals", args.approvalId);
    if (!approval || approval.status !== "pending") return;

    await ctx.db.patch("mcpApprovals", args.approvalId, {
      status: "expired" as const,
      resolvedAt: Date.now(),
    });
  },
});

export const recordMcpToolCall = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    providerId: v.string(),
    toolName: v.string(),
    status: v.union(
      v.literal("ok"),
      v.literal("error"),
      v.literal("denied"),
      v.literal("blocked"),
    ),
    argsDigest: v.string(),
    redactionSummary: v.optional(v.string()),
    durationMs: v.number(),
    errorMessage: v.optional(v.string()),
    mcpInvocationId: v.optional(v.string()),
    /** Set to record the connection's "last used" time on ok/error calls. */
    projectConnectionId: v.optional(v.id("projectConnections")),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    // Idempotent per (invocation, status), for the same reason as the approval
    // row: the audit write is already inside a memoized step, and this closes the
    // window where a lost checkpoint would duplicate the row. Keyed on status as
    // well as invocation because one invocation can legitimately record two
    // outcomes — for example `denied` and then nothing, or `blocked` after a lost
    // claim.
    if (args.mcpInvocationId) {
      const existing = await ctx.db
        .query("mcpToolAuditLog")
        .withIndex("by_invocation", (q) =>
          q.eq("mcpInvocationId", args.mcpInvocationId),
        )
        // One row per status this invocation recorded, so a handful at most.
        .collect();

      if (
        existing.some(
          (row) => row.projectId === args.projectId && row.status === args.status,
        )
      ) {
        return;
      }
    }

    const project = await ctx.db.get("projects", args.projectId);
    if (!project) {
      throw new Error("Project not found");
    }

    await ctx.db.insert("mcpToolAuditLog", {
      projectId: args.projectId,
      ownerId: project.ownerId,
      providerId: args.providerId,
      toolName: args.toolName,
      status: args.status,
      argsDigest: args.argsDigest,
      redactionSummary: args.redactionSummary,
      durationMs: args.durationMs,
      errorMessage: args.errorMessage,
      createdAt: Date.now(),
      mcpInvocationId: args.mcpInvocationId,
    });

    // Denied/blocked calls never reached the service, so they don't count as use.
    if (!args.projectConnectionId || (args.status !== "ok" && args.status !== "error")) return;
    const link = await ctx.db.get("projectConnections", args.projectConnectionId);
    if (link?.projectId !== project._id) return;
    // shortcut: reads the connection on every ok/error call, so a concurrent write to it
    // (refresh, reconnect) can OCC-retry this audit mutation; move lastUsedAt to its own
    // table if swarm-scale tool calls make that contention show up.
    const connection = await ctx.db.get("userConnections", link.userConnectionId);
    if (connection?.userId !== project.ownerId) return;
    const now = Date.now();
    // Throttled so a busy run doesn't rewrite the connection on every call.
    if (now - (connection.lastUsedAt ?? 0) >= LAST_USED_THROTTLE_MS) {
      await ctx.db.patch("userConnections", connection._id, { lastUsedAt: now });
    }
  },
});

const LAST_USED_THROTTLE_MS = 60_000;


/**
 * Read a project row.
 *
 * Used by the agent to resolve the project owner, which approval rows and audit
 * entries are attributed to. Read from the project rather than passed in, so an
 * approval prompt can only ever be shown to the person who owns the work.
 */
export const getProjectById = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return await ctx.db.get("projects", args.projectId);
  },
});

/** How many of the owner's projects a new style looks back on. */
const STYLES_BACK = 5;

/** The styles of the owner's last other projects, newest first. */
export const getRecentStyles = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.array(styleUsedValidator),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    const project = await ctx.db.get("projects", projectId);
    if (!project) return [];
    const latest = await ctx.db
      .query("projects")
      .withIndex("by_ownerId_and_updatedAt", (q) => q.eq("ownerId", project.ownerId))
      .order("desc")
      .take(STYLES_BACK + 1);
    return latest.flatMap(({ _id, styleUsed }) => (_id !== projectId && styleUsed ? [styleUsed] : [])).slice(0, STYLES_BACK);
  },
});

/** Kept without a new `updatedAt`: the owner changed nothing. */
export const saveStyleUsed = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects"), style: styleUsedValidator },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, style }) => {
    validateInternalKey(internalKey);
    if (await ctx.db.get("projects", projectId)) await ctx.db.patch("projects", projectId, { styleUsed: style });
    return null;
  },
});

/** Convex's clock, for a sync point compared with run `_creationTime`. A mutation, so the time is not cached. */
export const convexNow = mutation({
  args: { internalKey: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return Date.now();
  },
});

/** The project when `userId` owns it and it is not being deleted, else `null`. */
const ownedProjectOrNull = async (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  userId: string,
) => {
  const project = await ctx.db.get("projects", projectId);
  return project?.ownerId === userId && project.deletingAt === undefined
    ? project
    : null;
};

/**
 * The project when `userId` owns it, else `null`: missing, someone else's and
 * malformed ids all look the same, so API routes can answer 404 to all three
 * without revealing which projects exist (#208).
 */
export const getOwnedProject = query({
  args: {
    internalKey: v.string(),
    projectId: v.string(),
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const projectId = ctx.db.normalizeId("projects", args.projectId);
    return projectId ? await ownedProjectOrNull(ctx, projectId, args.userId) : null;
  },
});

/** `getOwnedProject` for a conversation: `null` unless `userId` owns its project. */
export const getOwnedConversation = query({
  args: {
    internalKey: v.string(),
    conversationId: v.string(),
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const conversationId = ctx.db.normalizeId("conversations", args.conversationId);
    const conversation = conversationId
      ? await ctx.db.get("conversations", conversationId)
      : null;
    if (!conversation) return null;
    const project = await ownedProjectOrNull(ctx, conversation.projectId, args.userId);
    return project ? conversation : null;
  },
});


/**
 * Create or replace a public environment variable from the server.
 *
 * The `envVars.setPublicEnvVar` counterpart is client-callable and authenticates
 * the user; this one is `internalKey`-gated for the agent, which acts on the
 * project owner's behalf and has no user session.
 *
 * Public values are stored in plaintext because they are public by definition — a
 * `NEXT_PUBLIC_` variable is inlined into client JavaScript by the bundler whatever
 * we do here, so encrypting it would add a decrypt step to every preview boot while
 * protecting nothing.
 */
export const setPublicEnvVarInternal = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    ownerId: v.string(),
    key: v.string(),
    value: v.string(),
  },
  returns: v.id("projectEnvVars"),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    // The row's ownerId decides who may delete it later (`envVars.deleteEnvVar`),
    // so it must be the project's real owner (#211).
    if (!(await ownedProjectOrNull(ctx, args.projectId, args.ownerId))) {
      throw appError("NOT_FOUND", "Project not found");
    }

    if (publicValueSecretRule(args.value)) {
      throw appError(
        "INVALID_ARGUMENT",
        "This looks like a secret key and would be published in the browser bundle. " +
          "Use a name without a public prefix and store it as a secret instead.",
      );
    }

    const existing = await ctx.db
      .query("projectEnvVars")
      .withIndex("by_project_and_key", (q) =>
        q.eq("projectId", args.projectId).eq("key", args.key)
      )
      .first();

    const now = Date.now();
    await bumpEnvGeneration(ctx, args.projectId);

    if (existing) {
      await ctx.db.patch("projectEnvVars", existing._id, {
        visibility: "public" as const,
        plainValue: args.value,
        maskedPreview: args.value,
        // Clear any sealed payload from when this key was a secret, so the row does
        // not carry two competing values.
        secretRef: undefined,
        kekProvider: undefined,
        kekKeyId: undefined,
        wrappedDek: undefined,
        ciphertext: undefined,
        iv: undefined,
        authTag: undefined,
        source: "integration" as const,
        updatedAt: now,
      });
      return existing._id;
    }

    return await ctx.db.insert("projectEnvVars", {
      projectId: args.projectId,
      ownerId: args.ownerId,
      key: args.key,
      visibility: "public" as const,
      plainValue: args.value,
      maskedPreview: args.value,
      source: "integration" as const,
      updatedAt: now,
    });
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// AI provider keys (BYOK)
//
// Same contract as the integrations above: the Next.js routes test and seal a
// key, Convex stores only ciphertext, and every read is owner-scoped so
// internalKey is not a master key over every user's keys.
// ─────────────────────────────────────────────────────────────────────────────

export const createAiProviderKey = mutation({
  args: {
    internalKey: v.string(),
    userId: v.string(),
    provider: aiProviderValidator,
    label: v.string(),
    baseUrl: v.optional(v.string()),
    modelIds: v.optional(v.array(v.string())),
    secretRef: v.string(),
    maskedPreview: v.string(),
    fingerprint: v.optional(v.string()),
    ...sealedFields,
  },
  handler: async (ctx, { internalKey, ...args }) => {
    validateInternalKey(internalKey);

    const now = Date.now();
    // Only stored after a successful connection test.
    return await ctx.db.insert("aiProviderKeys", {
      ...args,
      status: "active",
      lastTestedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateAiProviderKeyStatus = mutation({
  args: {
    internalKey: v.string(),
    keyId: v.id("aiProviderKeys"),
    userId: v.string(),
    status: v.union(v.literal("active"), v.literal("invalid")),
    statusMessage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const key = await ctx.db.get("aiProviderKeys", args.keyId);
    if (!key || key.userId !== args.userId) {
      throw appError("NOT_FOUND", "AI provider key not found");
    }

    const now = Date.now();
    await ctx.db.patch("aiProviderKeys", args.keyId, {
      status: args.status,
      statusMessage: args.statusMessage,
      lastTestedAt: now,
      updatedAt: now,
    });
  },
});

/** The sealed key, only when `userId` owns it. For the test-connection route. */
export const getAiProviderKeyForUser = query({
  args: {
    internalKey: v.string(),
    keyId: v.id("aiProviderKeys"),
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const key = await ctx.db.get("aiProviderKeys", args.keyId);
    return key && key.userId === args.userId ? key : null;
  },
});

/**
 * The user's default key (sealed) and model, for the editor AI routes. Null when
 * the default is the platform, so the caller uses Codenaya's model. A default
 * whose key no longer exists comes back as `key: null`.
 */
export const getDefaultAiProviderKey = query({
  args: {
    internalKey: v.string(),
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const preferences = await ctx.db
      .query("userAiPreferences")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!preferences?.defaultKeyId) {
      return null;
    }

    const key = await ctx.db.get("aiProviderKeys", preferences.defaultKeyId);
    return {
      key: key && key.userId === args.userId ? key : null,
      modelId: preferences.defaultModelId,
    };
  },
});

/**
 * The sealed key for an agent run, only when the key's owner is the project's
 * owner, so a wrong or crafted keyId cannot spend another user's key.
 */
export const getAiProviderKeyForRun = query({
  args: {
    internalKey: v.string(),
    keyId: v.id("aiProviderKeys"),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const project = await ctx.db.get("projects", args.projectId);
    const key = await ctx.db.get("aiProviderKeys", args.keyId);
    return project && key && key.userId === project.ownerId ? key : null;
  },
});

/** Records that an agent run used the key, for the settings page. */
export const markAiProviderKeyUsed = mutation({
  args: {
    internalKey: v.string(),
    keyId: v.id("aiProviderKeys"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const key = await ctx.db.get("aiProviderKeys", args.keyId);
    if (key) {
      await ctx.db.patch("aiProviderKeys", args.keyId, { lastUsedAt: Date.now() });
    }
  },
});

// ─── Skills ───

/**
 * The project's enabled skills, with bodies, for the agent's skill index.
 * Only the project owner's skills are read, as in `getProjectMcpConnections`.
 */
export const getProjectSkills = query({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const project = await ctx.db.get("projects", args.projectId);
    if (!project) {
      throw new Error("Project not found");
    }

    const skills = await resolveProjectSkills(ctx, project);
    return skills.filter((skill) => skill.enabled);
  },
});
