import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import {
  MAX_CHECKPOINT_FILES,
  MAX_CHECKPOINTS_PER_PROJECT,
  applyTree,
  assertNoRunningAgent,
  createCheckpoint,
  runningAgent,
  withPaths,
} from "./checkpoints";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { folderRepoPath, isInside } from "./projectTransfer";
import { getOwnedProject } from "./projects";

/**
 * GitHub sync (#343): a push turns the agent runs since the last sync into
 * commits, one per run. More runs than this can't all still have the
 * checkpoint their tree comes from, so the push falls back to one commit.
 */
export const MAX_PUSH_RUNS = MAX_CHECKPOINTS_PER_PROJECT;

/** When the commits the next push builds on were made. */
export const syncedAt = (sync: NonNullable<Doc<"projects">["githubSync"]>) =>
  sync.pullRequest?.headAt ?? sync.syncBranchAt ?? sync.lastSyncedAt;

/**
 * Finished agent runs that may have written files since `since`, oldest
 * first, at most MAX_PUSH_RUNS. Plan-mode replies wrote nothing. `more` is set
 * when there are runs past those. Replaced runs count only `withReplaced`: they
 * are gone from the chat, but they did write files.
 */
export async function runsSince(
  ctx: QueryCtx,
  projectId: Id<"projects">,
  since: number,
  { withReplaced = false } = {},
) {
  const finished = (status: "completed" | "cancelled") =>
    ctx.db
      .query("messages")
      .withIndex("by_project_status", (q) =>
        q.eq("projectId", projectId).eq("status", status).gt("_creationTime", since),
      )
      .take(MAX_PUSH_RUNS + 1);
  const batches = [await finished("completed"), await finished("cancelled")];
  const runs = batches
    .flat()
    .filter((message) => message.role === "assistant" && message.mode !== "plan")
    .filter((message) => withReplaced || message.replacedAt === undefined)
    .sort((a, b) => a._creationTime - b._creationTime);
  return {
    runs: runs.slice(0, MAX_PUSH_RUNS),
    more: runs.length > MAX_PUSH_RUNS || batches.some((batch) => batch.length > MAX_PUSH_RUNS),
  };
}

/**
 * Runs not pushed yet, for the export button's dot, and whether one is still
 * running (its edits would land in a later run's commit). Null when not linked.
 */
export const unpushedRuns = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, args.projectId, identity.subject);
    if (!project.githubSync) return null;
    const { runs, more } = await runsSince(ctx, project._id, syncedAt(project.githubSync));
    const running = await runningAgent(ctx, project._id);
    return { count: runs.length, more, running: running !== null };
  },
});

/** Lets the agent fix failed checks of the project's pull request by itself, or not (0). */
export const setFixFailedChecks = mutation({
  args: { projectId: v.id("projects"), tries: v.union(v.literal(0), v.literal(1), v.literal(2)) },
  returns: v.null(),
  handler: async (ctx, { projectId, tries }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    await ctx.db.patch("projects", projectId, { fixFailedChecks: tries === 0 ? undefined : { tries } });
    return null;
  },
});

/** Shown beside the setting: what became of the last automatic fix. */
export const noteFixFailedChecks = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects"), note: v.string() },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, note }) => {
    validateInternalKey(internalKey);
    const project = await ctx.db.get("projects", projectId);
    if (project?.fixFailedChecks) {
      await ctx.db.patch("projects", projectId, {
        fixFailedChecks: { ...project.fixFailedChecks, note: note.slice(0, MAX_FIX_NOTE) },
      });
    }
    return null;
  },
});

const MAX_FIX_NOTE = 500;
/** How far back in a chat the last reply's model is looked for. */
const MAX_MODEL_LOOKBACK = 20;

/** How many of the newest chats are looked through for one that isn't a lead chat. */
const MAX_CHAT_LOOKBACK = 20;

/**
 * What an automatic fix goes by: the runs since the last sync, whether one is
 * going, and the owner's newest chat that is not put away or a lead chat, with the model it last used.
 */
export const fixContext = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.object({
    runs: v.array(v.id("messages")),
    running: v.boolean(),
    conversationId: v.union(v.id("conversations"), v.null()),
    model: v.optional(v.object({ keyId: v.optional(v.string()), modelId: v.string() })),
  }),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    const project = await ctx.db.get("projects", projectId);
    const { runs } = project?.githubSync
      ? await runsSince(ctx, projectId, syncedAt(project.githubSync))
      : { runs: [] };
    const newest = await ctx.db
      .query("conversations")
      .withIndex("by_projectId_and_botId_and_archivedAt", (q) =>
        q.eq("projectId", projectId).eq("botId", undefined).eq("archivedAt", undefined))
      .order("desc")
      .take(MAX_CHAT_LOOKBACK);
    // A lead chat only plans: it would change nothing.
    const conversation = newest.find(({ lead }) => !lead);
    const messages = conversation
      ? await ctx.db
          .query("messages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
          .order("desc")
          .take(MAX_MODEL_LOOKBACK)
      : [];
    const used = messages.find(({ runModel }) => runModel)?.runModel;
    return {
      runs: runs.map(({ _id }) => _id),
      running: (await runningAgent(ctx, projectId)) !== null,
      conversationId: conversation?._id ?? null,
      ...(used ? { model: { modelId: used.modelId, ...(used.keyId ? { keyId: used.keyId } : {}) } } : {}),
    };
  },
});

export const treeEntryValidator = v.object({
  path: v.string(),
  type: v.union(v.literal("file"), v.literal("folder")),
  content: v.optional(v.string()),
  storageId: v.optional(v.id("_storage")),
});

/** "Before pull" (#343): a checkpoint with no run, so the pull can be undone. */
export const createPullCheckpoint = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects"), label: v.string() },
  returns: v.id("checkpoints"),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertNoRunningAgent(ctx, args.projectId, "pulling");
    const checkpointId = await createCheckpoint(ctx, { projectId: args.projectId, label: args.label });
    await ctx.db.patch("projects", args.projectId, { activePullCheckpointId: checkpointId });
    return checkpointId;
  },
});

/** Whether an agent run is in progress, so the pull route can refuse up front (#343). */
export const isAgentRunning = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    return (await runningAgent(ctx, args.projectId)) !== null;
  },
});

const RESTORE_HINT = 'Restore the "Before pull" checkpoint from the history if needed, then pull again.';

/**
 * A pull writes only while the project is as its "Before pull" checkpoint
 * left it (#343): still the active pull (no cancel or newer sync since), no
 * run since, none running. A retry after a
 * backoff would otherwise write GitHub's tree over a finished run that no
 * checkpoint holds. Runs are checked themselves, not their checkpoints, which
 * are best effort.
 */
export async function assertPullCanWrite(
  ctx: QueryCtx,
  projectId: Id<"projects">,
  checkpointId: Id<"checkpoints">,
) {
  const project = await ctx.db.get("projects", projectId);
  if (project?.activePullCheckpointId !== checkpointId) {
    throw appError("CONFLICT", `The pull was cancelled or replaced by another sync. ${RESTORE_HINT}`);
  }
  const checkpoint = await ctx.db.get("checkpoints", checkpointId);
  const since = checkpoint && (await runsSince(ctx, projectId, checkpoint._creationTime, { withReplaced: true }));
  if (
    !since ||
    since.runs.length > 0 ||
    since.more ||
    (await runningAgent(ctx, projectId))
  ) {
    throw appError("CONFLICT", `The project changed during the pull. ${RESTORE_HINT}`);
  }
}

/**
 * A pull of the project's own repository leaves the folder of the second one
 * alone (ADR 0022): refused when it would write there, and `keep` gets
 * everything in it, so nothing is deleted.
 */
async function keepFolderRepo(
  ctx: MutationCtx,
  projectId: Id<"projects">,
  link: NonNullable<Doc<"projects">["folderRepo"]>,
  pulled: { path: string; type: "file" | "folder" }[],
  keep?: Map<string, "file" | "folder">,
) {
  // applyTree refuses a project with more files.
  const files = await ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(MAX_CHECKPOINT_FILES);
  const folder = folderRepoPath(files, link);
  const clash = pulled.find(
    ({ path, type }) => isInside(path, folder) || (type === "file" && isInside(folder, path)),
  );
  if (clash) {
    throw appError(
      "CONFLICT",
      `GitHub has ${clash.path} too, where your second repository is. Rename that folder here, then try again.`,
    );
  }
  if (!keep) return;
  for (const { file, path } of withPaths(files)) {
    if (isInside(path, folder) || (file.type === "folder" && isInside(folder, path))) keep.set(path, file.type);
  }
  if (keep.size > MAX_CHECKPOINT_FILES) {
    throw appError(
      "LIMIT_EXCEEDED",
      `With your second repository, the project would exceed ${MAX_CHECKPOINT_FILES} files and folders.`,
    );
  }
}

/**
 * One batch of a pull (#343): writes these files over the project's. With
 * `tree` (the whole pulled tree, sent once before the batches), it first
 * deletes every path the tree doesn't have, so the batches never push the
 * project over the file cap.
 */
export const applyPulledFiles = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    // The pull's "Before pull" checkpoint.
    checkpointId: v.id("checkpoints"),
    entries: v.array(treeEntryValidator),
    tree: v.optional(v.array(v.object({ path: v.string(), type: treeEntryValidator.fields.type }))),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    await assertPullCanWrite(ctx, args.projectId, args.checkpointId);
    const keep = args.tree && new Map(args.tree.map(({ path, type }) => [path, type]));
    const link = (await ctx.db.get("projects", args.projectId))?.folderRepo;
    if (link) await keepFolderRepo(ctx, args.projectId, link, [...args.entries, ...(args.tree ?? [])], keep);
    await applyTree(ctx, args.projectId, args.entries, keep);
    return null;
  },
});

/**
 * Puts one file back as the last commit sent has it, or deletes it when that
 * commit has none. Saves a checkpoint first, in the same transaction, so it can
 * be undone. No other file or folder is replaced.
 */
export const discardFileChange = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    path: v.string(),
    // The file as committed; left out when the commit has no such file.
    file: v.optional(v.object({ content: v.optional(v.string()), storageId: v.optional(v.id("_storage")) })),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, path, file }) => {
    validateInternalKey(internalKey);
    await assertNoRunningAgent(ctx, projectId, "discarding changes");
    const project = await ctx.db.get("projects", projectId);
    if (project?.activePullCheckpointId) {
      throw appError("CONFLICT", "A pull is in progress. Try again once it is done.");
    }
    // Refuses a project with more files than one checkpoint holds.
    await createCheckpoint(ctx, { projectId, label: `Before discarding changes in ${path}` });
    const files = await ctx.db
      .query("files")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .take(MAX_CHECKPOINT_FILES);
    const live = new Map(withPaths(files).map((entry) => [entry.path, entry.file.type]));
    const link = project?.folderRepo;
    if (link && isInside(path, folderRepoPath(files, link))) {
      throw appError("CONFLICT", `${path} is where your second repository is, so it was left alone.`);
    }

    if (!file) {
      if (live.get(path) !== "file") throw appError("NOT_FOUND", "This file is no longer in the project.");
      live.delete(path);
      await applyTree(ctx, projectId, [], live);
      return null;
    }
    const segments = path.split("/");
    const folders = segments.slice(1).map((_, i) => segments.slice(0, i + 1).join("/"));
    const inTheWay = folders.find((folder) => live.get(folder) === "file") ?? (live.get(path) === "folder" ? path : null);
    if (inTheWay) {
      throw appError("CONFLICT", `${inTheWay} is in the way now. Rename or delete it first.`);
    }
    await applyTree(ctx, projectId, [
      ...folders.map((folder) => ({ path: folder, type: "folder" as const })),
      { path, type: "file", ...file },
    ]);
    return null;
  },
});

/** Ends a pull (#343): moves the sync point to the pulled commit, so later pushes build on it. */
export const finishPull = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    checkpointId: v.id("checkpoints"),
    sha: v.string(),
    // The branch `sha` is on, when the project switches to it.
    branch: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const project = await ctx.db.get("projects", args.projectId);
    if (!project?.githubSync) throw new Error("Project is not linked to a GitHub repository");
    await assertPullCanWrite(ctx, args.projectId, args.checkpointId);
    const { repo } = project.githubSync;
    const branch = args.branch ?? project.githubSync.branch;
    await ctx.db.patch("projects", args.projectId, {
      githubSync: { repo, branch, lastSyncedSha: args.sha, lastSyncedAt: Date.now() },
      activePullCheckpointId: undefined,
    });
    return null;
  },
});
