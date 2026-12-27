import { v } from "convex/values";

import { runWrittenPaths } from "../src/features/conversations/agent-steps";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { validateInternalKey } from "./internalKey";
import { readMail } from "./helperMessages";
import { hasUnreadSteers } from "./messageQueue";
import { MAX_SWARM_AGENTS } from "./swarm";

/**
 * What a swarm's main agent waits for while its helpers work (ADR 0027). How a
 * helper ended stays on its row until a turn has read it, so nothing depends on
 * an event arriving, arriving once, or arriving alone.
 */

/** A task the user stopped is over when its worker says so: until then it may finish the step it is on. */
const isOver = ({ status, stoppedByUser, writtenPaths }: Doc<"agentTasks">) =>
  (status === "done" || status === "error") && (!stoppedByUser || writtenPaths !== undefined);

/** The reply's tasks, and of those the ones the main agent started itself. */
const tasksOf = async (ctx: QueryCtx, messageId: Id<"messages">) => {
  const all = await ctx.db.query("agentTasks")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .take(MAX_SWARM_AGENTS);
  return { all, own: all.filter(({ parentTaskId }) => parentTaskId === undefined) };
};

/** Whether there is something for the main agent to read, and which helpers still work. Changes nothing. */
export const look = query({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    /** As in `messageQueue.readSteers`. */
    after: v.optional(v.number()),
    images: v.boolean(),
  },
  returns: v.object({
    ended: v.boolean(),
    unread: v.boolean(),
    open: v.array(v.object({
      agentTaskId: v.id("agentTasks"), role: v.union(v.literal("worker"), v.literal("sub-orchestrator")), createdAt: v.number(),
    })),
  }),
  handler: async (ctx, { internalKey, messageId, after, images }) => {
    validateInternalKey(internalKey);
    const reply = await ctx.db.get("messages", messageId);
    if (reply?.status !== "processing") return { ended: true, unread: false, open: [] };
    const { own } = await tasksOf(ctx, messageId);
    return {
      ended: false,
      unread: own.some((task) => (isOver(task) && task.readInTurn === undefined) || task.mail?.some(({ from, readInTurn }) => from === "helper" && readInTurn === undefined)) || await hasUnreadSteers(ctx, reply, { after, images }),
      open: own.filter((task) => !isOver(task))
        .map(({ _id, role, _creationTime }) => ({ agentTaskId: _id, role, createdAt: _creationTime })),
    };
  },
});

/**
 * How the helpers ended and what they wrote that no turn has read yet, for the main agent's `turn`.
 * A repeated read of the same turn gets the same ones again, so a lost answer loses none.
 */
export const read = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), turn: v.number() },
  returns: v.object({
    reports: v.array(v.object({
      taskId: v.string(), title: v.string(), ownedPaths: v.array(v.string()),
      status: v.union(v.literal("done"), v.literal("unfinished"), v.literal("error"), v.literal("stopped")),
      summary: v.string(), writtenPaths: v.array(v.string()), selfCheck: v.optional(v.string()),
      /** Titles of its own workers that the user stopped. */
      stoppedWorkers: v.array(v.string()),
      /** The main agent stopped it, not the user. */
      stoppedByAgent: v.boolean(),
      /** What the main agent wrote to it that it ended without reading. */
      unreadNotes: v.array(v.string()),
    })),
    messages: v.array(v.object({ taskId: v.string(), title: v.string(), text: v.string(), asks: v.boolean() })),
    open: v.array(v.object({ taskId: v.string(), title: v.string(), ownedPaths: v.array(v.string()) })),
  }),
  handler: async (ctx, { internalKey, messageId, turn }) => {
    validateInternalKey(internalKey);
    const { all, own } = await tasksOf(ctx, messageId);
    const messages = [];
    for (const task of own) {
      for (const { text, asks = false } of await readMail(ctx, task, "helper", turn)) messages.push({ taskId: task.taskId, title: task.title, text, asks });
    }
    const news = own.filter((task) => isOver(task) && (task.readInTurn ?? turn) === turn);
    for (const task of news) {
      if (task.readInTurn === undefined) await ctx.db.patch("agentTasks", task._id, { readInTurn: turn });
    }
    const report = (task: Doc<"agentTasks">) => {
      const workers = all.filter(({ parentTaskId }) => parentTaskId === task.taskId);
      return {
        taskId: task.taskId, title: task.title, ownedPaths: task.ownedPaths,
        status: task.stoppedByUser ? "stopped" as const : task.status === "error" ? "error" as const : task.unfinished ? "unfinished" as const : "done" as const,
        summary: task.summary ?? task.error ?? "",
        // A worker that failed or ran out of time named none.
        writtenPaths: task.writtenPaths ?? runWrittenPaths([task, ...workers].flatMap(({ steps }) => steps)),
        ...(task.selfCheck ? { selfCheck: task.selfCheck } : {}),
        stoppedWorkers: workers.filter(({ stoppedByUser }) => stoppedByUser).map(({ title }) => title),
        stoppedByAgent: task.stoppedByAgent ?? false,
        unreadNotes: (task.mail ?? []).filter(({ from, readInTurn }) => from === "main" && readInTurn === undefined).map(({ text }) => text),
      };
    };
    return {
      reports: news.map(report),
      messages,
      open: own.filter((task) => !isOver(task)).map(({ taskId, title, ownedPaths }) => ({ taskId, title, ownedPaths })),
    };
  },
});
