import { v } from "convex/values";

import { runWrittenPaths } from "../src/features/conversations/agent-steps";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { mergeMessageSteps, recordProgress } from "./messageSteps";
import { getOwnedProject } from "./projects";
import schema, { agentTaskInputValidator, agentTaskStatusValidator, messageStepValidator } from "./schema";
import { MAX_SWARM_AGENTS, platformMaxDepth } from "./swarm";

/** Whether another of the owner's platform swarms has queued or running tasks under a running message. */
const otherPlatformSwarmRunning = async (ctx: QueryCtx, ownerId: string, messageId: Id<"messages">) => {
  const checked = new Set<Id<"messages">>([messageId]);
  for (const status of ["queued", "running"] as const) {
    // Newest first: a task left running under a cancelled message is older than any swarm started since.
    const rows = await ctx.db.query("agentTasks")
      .withIndex("by_ownerId_and_platform_and_status", (q) =>
        q.eq("ownerId", ownerId).eq("platform", true).eq("status", status))
      .order("desc")
      .take(2 * MAX_SWARM_AGENTS);
    for (const row of rows) {
      if (checked.has(row.messageId)) continue;
      checked.add(row.messageId);
      if ((await ctx.db.get("messages", row.messageId))?.status === "processing") return true;
    }
  }
  return false;
};

export const RUN_ENDED_TASK_ERROR = "The run ended before this worker finished.";
export const STOPPED_TASK_ERROR = "You stopped this helper.";
const STOPPED_BY_AGENT_ERROR = "The main agent stopped this helper.";
const stoppedFields = (now: number) => ({ status: "error" as const, stoppedByUser: true, error: STOPPED_TASK_ERROR, endedAt: now, updatedAt: now });

/** Says in the running reply what a helper that the main agent started came to, or what the two wrote. Its workers are its own to tell of. */
export const sayInChat = async (ctx: MutationCtx, { _id, messageId, parentTaskId }: Doc<"agentTasks">, text: string, key = "") => {
  const message = parentTaskId === undefined ? await ctx.db.get("messages", messageId) : null;
  if (message?.status !== "processing") return;
  await recordProgress(ctx, message, [{
    id: `helper-${_id}${key}`, kind: "thinking", words: true, text, agentTaskId: _id, status: "done", startedAt: Date.now(),
  }]);
};

/** Stops a task, and with a sub-orchestrator its workers. Each still finishes the step it is on. */
export const stopWithWorkers = async (ctx: MutationCtx, task: Doc<"agentTasks">, { byAgent = false } = {}) => {
  const rows = await ctx.db.query("agentTasks")
    .withIndex("by_message", (q) => q.eq("messageId", task.messageId))
    .take(MAX_SWARM_AGENTS);
  const now = Date.now();
  for (const row of rows) {
    if (row._id !== task._id && row.parentTaskId !== task.taskId) continue;
    if (row.status === "done" || row.status === "error") continue;
    await ctx.db.patch("agentTasks", row._id, {
      ...stoppedFields(now), startedAt: row.startedAt ?? now,
      ...(byAgent ? { stoppedByAgent: true, error: STOPPED_BY_AGENT_ERROR } : {}),
    });
  }
  await sayInChat(ctx, task, `${task.title} stopped`);
};

/** A stopped worker ended for good, so its files are no longer its own. Its first word stands. */
const settleStopped = async (ctx: MutationCtx, task: Doc<"agentTasks">, writtenPaths = runWrittenPaths(task.steps)) => {
  if (task.stoppedByUser && task.writtenPaths === undefined) await ctx.db.patch("agentTasks", task._id, { writtenPaths });
};

/** Fails a message's queued or running tasks once its run has ended, so none stays "running" on the board (#649). */
export const closeOpenTasks = async (ctx: MutationCtx, messageId: Id<"messages">) => {
  const tasks = await ctx.db.query("agentTasks")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .take(MAX_SWARM_AGENTS);
  const now = Date.now();
  for (const task of tasks) {
    if (task.status === "done" || task.status === "error") continue;
    await ctx.db.patch("agentTasks", task._id, {
      status: "error", error: RUN_ENDED_TASK_ERROR, startedAt: task.startedAt ?? now, endedAt: now, updatedAt: now,
    });
  }
};

/**
 * Replays return the original rows without resetting their instructions or state.
 * A platform run (`byok` unset) gets sub-orchestrators only when SWARM_PLATFORM_MAX_DEPTH
 * allows them, and fans out only while no other platform swarm of the owner's runs.
 */
export const createTasks = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    projectId: v.id("projects"),
    tasks: v.array(agentTaskInputValidator),
    byok: v.optional(v.boolean()),
  },
  returns: v.array(v.id("agentTasks")),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const message = await ctx.db.get("messages", args.messageId);
    const project = await ctx.db.get("projects", args.projectId);
    if (!message || message.projectId !== args.projectId || !project || project.deletingAt !== undefined) {
      throw appError("NOT_FOUND", "Message not found");
    }
    if (message.role !== "assistant" || message.mode !== "swarm" || message.status !== "processing") {
      throw appError("INVALID_ARGUMENT", "Only a swarm reply can have tasks");
    }
    const platform = args.byok !== true;
    if (platform && platformMaxDepth() < 2 && args.tasks.some((task) => task.role === "sub-orchestrator")) {
      throw appError("INVALID_ARGUMENT", "Sub-orchestrators are off for platform models");
    }
    const existing = await ctx.db.query("agentTasks")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .take(MAX_SWARM_AGENTS + 1);
    const seedSnapshotId = existing.find((row) => row.seedSnapshotId)?.seedSnapshotId;
    let count = existing.length;
    const ids: Id<"agentTasks">[] = [];
    for (const task of args.tasks) {
      const row = await ctx.db.query("agentTasks")
        .withIndex("by_message_and_taskId", (q) => q.eq("messageId", args.messageId).eq("taskId", task.taskId))
        .unique();
      if (row) {
        ids.push(row._id);
        continue;
      }
      if (count >= MAX_SWARM_AGENTS) {
        throw appError("LIMIT_EXCEEDED", "Too many swarm agents");
      }
      // Checked once, before the first new row: a replay of created rows never trips it.
      if (platform && count === existing.length && await otherPlatformSwarmRunning(ctx, project.ownerId, args.messageId)) {
        throw appError("CONFLICT", "Another swarm is already running for this account");
      }
      // Its lead was stopped while it was planning: the worker never starts.
      const leadStopped = task.parentTaskId !== undefined && existing.some((lead) => lead.taskId === task.parentTaskId && lead.stoppedByUser);
      ids.push(await ctx.db.insert("agentTasks", {
        ...task,
        messageId: args.messageId,
        projectId: args.projectId,
        ownerId: project.ownerId,
        platform,
        ...(seedSnapshotId ? { seedSnapshotId } : {}),
        status: "queued",
        steps: [],
        updatedAt: Date.now(),
        ...(leadStopped ? { ...stoppedFields(Date.now()), startedAt: Date.now() } : {}),
      }));
      count++;
    }
    return ids;
  },
});

export const upsertTaskSteps = mutation({
  args: { internalKey: v.string(), agentTaskId: v.id("agentTasks"), steps: v.array(messageStepValidator) },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const task = await ctx.db.get("agentTasks", args.agentTaskId);
    // The project may have been deleted mid-run; a finished task's steps are final.
    // A stopped one still finishes the step it is on, and that may write files.
    if (!task || task.status === "done" || (task.status === "error" && !task.stoppedByUser)) return null;
    await ctx.db.patch("agentTasks", task._id, {
      steps: mergeMessageSteps(task.steps, args.steps),
      updatedAt: Date.now(),
    });
    return null;
  },
});

/**
 * Hands the worker its task: its event carries ids only. Replays return the
 * row as it stands without restarting it.
 */
export const startTask = mutation({
  args: {
    internalKey: v.string(),
    agentTaskId: v.id("agentTasks"),
    parentMessageId: v.id("messages"),
    projectId: v.id("projects"),
  },
  returns: agentTaskInputValidator.omit("parentTaskId").extend({
    messageId: v.id("messages"),
    projectId: v.id("projects"),
    status: agentTaskStatusValidator,
  }),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const task = await ctx.db.get("agentTasks", args.agentTaskId);
    if (!task || task.messageId !== args.parentMessageId || task.projectId !== args.projectId) {
      throw appError("NOT_FOUND", "Task not found");
    }
    const parent = await ctx.db.get("messages", args.parentMessageId);
    const project = await ctx.db.get("projects", args.projectId);
    if (!parent || parent.projectId !== args.projectId || parent.status !== "processing" || parent.mode !== "swarm" ||
      !project || project.deletingAt !== undefined) throw appError("NOT_FOUND", "Active swarm not found");
    let status = task.status;
    if (status === "queued") {
      const now = Date.now();
      status = "running";
      await ctx.db.patch("agentTasks", task._id, { status, startedAt: now, updatedAt: now });
    }
    const { role, ownedPaths, brief, title, modelId, model, taskId, messageId, projectId } = task;
    return { role, ownedPaths, brief, title, modelId, model, taskId, messageId, projectId, status };
  },
});

export const finishTask = mutation({
  args: {
    internalKey: v.string(),
    agentTaskId: v.id("agentTasks"),
    status: v.union(v.literal("done"), v.literal("error")),
    summary: v.optional(v.string()),
    error: v.optional(v.string()),
    selfCheck: v.optional(v.string()),
    writtenPaths: v.optional(v.array(v.string())),
    unfinished: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const task = await ctx.db.get("agentTasks", args.agentTaskId);
    if (task) await settleStopped(ctx, task, args.writtenPaths);
    if (!task || task.status === "done" || task.status === "error") return null;
    const now = Date.now();
    await ctx.db.patch("agentTasks", task._id, {
      status: args.status,
      summary: args.summary,
      error: args.error,
      ...(args.selfCheck !== undefined ? { selfCheck: args.selfCheck } : {}),
      ...(args.writtenPaths !== undefined ? { writtenPaths: args.writtenPaths } : {}),
      ...(args.unfinished ? { unfinished: true } : {}),
      startedAt: task.startedAt ?? now,
      endedAt: now,
      updatedAt: now,
    });
    await sayInChat(ctx, task, `${task.title} ${args.status === "error" ? "failed" : args.unfinished ? "stopped before all of it was done" : "finished"}`);
    // A failed sub-orchestrator's workers can't report to anyone.
    if (args.status === "error" && task.role === "sub-orchestrator") {
      const children = await ctx.db.query("agentTasks")
        .withIndex("by_message", (q) => q.eq("messageId", task.messageId))
        .take(MAX_SWARM_AGENTS);
      for (const child of children) {
        if (child.parentTaskId !== task.taskId || child.status === "done" || child.status === "error") continue;
        await ctx.db.patch("agentTasks", child._id, {
          status: "error", error: "Parent sub-orchestrator failed.", startedAt: child.startedAt ?? now, endedAt: now, updatedAt: now,
        });
      }
    }
    return null;
  },
});

/** For a worker that ends without a report, because the user stopped its task before it began. */
export const confirmStop = mutation({
  args: { internalKey: v.string(), agentTaskId: v.id("agentTasks") },
  returns: v.null(),
  handler: async (ctx, { internalKey, agentTaskId }) => {
    validateInternalKey(internalKey);
    const task = await ctx.db.get("agentTasks", agentTaskId);
    if (task) await settleStopped(ctx, task);
    return null;
  },
});

/**
 * Stops one queued or running task of the caller's run, and a lead's unfinished
 * workers with it. Cooperative: the worker ends at its next model call, which
 * `credits.startModelCall` refuses. Missing, malformed and foreign ids get the same error.
 */
export const stopTask = mutation({
  args: { agentTaskId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const id = ctx.db.normalizeId("agentTasks", args.agentTaskId);
    const task = id && await ctx.db.get("agentTasks", id);
    const project = task && await ctx.db.get("projects", task.projectId);
    if (!task || !project || project.ownerId !== identity.subject || project.deletingAt !== undefined) {
      throw appError("NOT_FOUND", "Task not found");
    }
    // It finished, or its run ended, before the click arrived.
    if (task.status === "done" || task.status === "error") return null;
    if ((await ctx.db.get("messages", task.messageId))?.status !== "processing") return null;
    await stopWithWorkers(ctx, task);
    return null;
  },
});

/** The message's tasks that the user stopped, for the report to the agent that delegated them. */
export const listStopped = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.array(v.object({ taskId: v.string(), title: v.string(), steps: v.array(messageStepValidator) })),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const rows = await ctx.db.query("agentTasks")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .take(MAX_SWARM_AGENTS);
    return rows.filter((row) => row.stoppedByUser).map(({ taskId, title, steps }) => ({ taskId, title, steps }));
  },
});

/** The swarm's foundation snapshot, for the cleanup of a run that ended without its own. */
export const getSeedSnapshot = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    // Every row of a message gets the same id (setSeedSnapshot, createTasks).
    const task = await ctx.db.query("agentTasks")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .first();
    return task?.seedSnapshotId ?? null;
  },
});

/**
 * Stores the swarm's foundation snapshot on its task rows, for the workers' self-checks.
 * Refused (`CONFLICT`) once the run or every task has ended: its cleanup is over, so the caller deletes the snapshot.
 */
export const setSeedSnapshot = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), snapshotId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const tasks = await ctx.db.query("agentTasks")
      .withIndex("by_message", (q) => q.eq("messageId", args.messageId))
      .take(MAX_SWARM_AGENTS);
    if (!tasks.some(({ status }) => status === "queued" || status === "running") || (await ctx.db.get("messages", args.messageId))?.status !== "processing") {
      throw appError("CONFLICT", "The run has ended");
    }
    for (const task of tasks) await ctx.db.patch("agentTasks", task._id, { seedSnapshotId: args.snapshotId });
    return null;
  },
});

/**
 * Takes one of the swarm's `max` self-check slots for this task. A slot is any
 * task's self-check that was not skipped, across both depths (at most two).
 * Retries keep a slot already taken. An ended run gets none.
 */
export const claimSelfCheck = mutation({
  args: { internalKey: v.string(), agentTaskId: v.id("agentTasks"), max: v.number() },
  returns: v.union(v.object({ seedSnapshotId: v.string() }), v.object({ skipped: v.string() })),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const task = await ctx.db.get("agentTasks", args.agentTaskId);
    if (!task || task.status === "done" || task.status === "error") return { skipped: "task finished" };
    if ((await ctx.db.get("messages", task.messageId))?.status !== "processing") return { skipped: "run stopped" };
    const { seedSnapshotId } = task;
    if (!seedSnapshotId) return { skipped: "its test sandbox was not ready in time" };
    if (task.selfCheck === "running") return { seedSnapshotId };
    const siblings = await ctx.db.query("agentTasks")
      .withIndex("by_message", (q) => q.eq("messageId", task.messageId))
      .take(MAX_SWARM_AGENTS);
    const taken = siblings.filter((row) => row.selfCheck !== undefined && !row.selfCheck.startsWith("skipped")).length;
    const max = Math.min(args.max, 2);
    if (!(taken < max)) return { skipped: `limit of ${max} per run reached` };
    await ctx.db.patch("agentTasks", task._id, { selfCheck: "running", updatedAt: Date.now() });
    return { seedSnapshotId };
  },
});

export const listForMessage = query({
  args: { messageId: v.id("messages") },
  returns: v.array(schema.tables.agentTasks.validator.extend({
    _id: v.id("agentTasks"),
    _creationTime: v.number(),
  })),
  handler: async (ctx, { messageId }) => {
    const identity = await verifyAuth(ctx);
    const message = await ctx.db.get("messages", messageId);
    // A message deleted mid-view has no tasks left to show; its rows went with it.
    if (!message) return [];
    await getOwnedProject(ctx, message.projectId, identity.subject);
    return await ctx.db.query("agentTasks")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .order("asc")
      .take(MAX_SWARM_AGENTS);
  },
});
