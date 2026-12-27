import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, type MutationCtx } from "./_generated/server";
import { sayInChat, stopWithWorkers } from "./agentTasks";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { MAX_HELPER_MESSAGE_CHARS, MAX_MESSAGES_FROM_HELPER, MAX_MESSAGES_TO_HELPER } from "./swarm";

/**
 * What a swarm's main agent and its helpers write to each other while they work
 * (ADR 0028). A message lies on the helper's row until a turn of the other side
 * has read it, and shows in the chat. Only the run's own functions call these.
 */

/** "full": the helper's messages are used up. "ended": it has reported, was stopped, or its run is over. */
const sentValidator = v.union(v.literal("sent"), v.literal("full"), v.literal("ended"));

const isWorking = async (ctx: MutationCtx, task: Doc<"agentTasks">) =>
  (task.status === "queued" || task.status === "running") && (await ctx.db.get("messages", task.messageId))?.status === "processing";

const send = async (ctx: MutationCtx, task: Doc<"agentTasks">, message: { from: "helper" | "main"; text: string; asks?: boolean }) => {
  if (!message.text.trim() || message.text.length > MAX_HELPER_MESSAGE_CHARS) throw appError("INVALID_ARGUMENT", "A message needs 1 to 600 characters");
  if (!await isWorking(ctx, task)) return "ended" as const;
  const mail = task.mail ?? [];
  // The step that sends can run twice. Once read, the same words are a new message: a second "Yes." answers a second question.
  if (mail.some(({ from, text, readInTurn }) => from === message.from && text === message.text && readInTurn === undefined)) return "sent" as const;
  const limit = message.from === "helper" ? MAX_MESSAGES_FROM_HELPER : MAX_MESSAGES_TO_HELPER;
  if (mail.filter(({ from }) => from === message.from).length >= limit) return "full" as const;
  await ctx.db.patch("agentTasks", task._id, { mail: [...mail, message] });
  const line = message.from === "main" ? `To ${task.title}:` : `${task.title} ${message.asks ? "asks" : "says"}:`;
  await sayInChat(ctx, task, `${line} ${message.text}`, `-${mail.length}`);
  return "sent" as const;
};

/** A helper the main agent started itself, by the id its plan gave it. */
const ownHelper = async (ctx: MutationCtx, messageId: Id<"messages">, taskId: string) => {
  const task = await ctx.db.query("agentTasks")
    .withIndex("by_message_and_taskId", (q) => q.eq("messageId", messageId).eq("taskId", taskId))
    .first();
  return task && task.parentTaskId === undefined ? task : null;
};

/** A helper tells or asks the main agent. */
export const toMain = mutation({
  args: { internalKey: v.string(), agentTaskId: v.id("agentTasks"), text: v.string(), asks: v.boolean() },
  returns: sentValidator,
  handler: async (ctx, { internalKey, agentTaskId, text, asks }) => {
    validateInternalKey(internalKey);
    const task = await ctx.db.get("agentTasks", agentTaskId);
    // A sub-orchestrator's worker has nobody to write to: its lead waits for its report.
    if (!task || task.parentTaskId !== undefined) return "ended";
    return await send(ctx, task, { from: "helper", text, asks });
  },
});

/** The main agent answers or corrects one of its helpers. */
export const toHelper = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), helper: v.string(), text: v.string() },
  returns: v.union(sentValidator, v.literal("unknown")),
  handler: async (ctx, { internalKey, messageId, helper, text }) => {
    validateInternalKey(internalKey);
    const task = await ownHelper(ctx, messageId, helper);
    return task ? await send(ctx, task, { from: "main", text }) : "unknown";
  },
});

/** The main agent stops one of its helpers, as its owner can (`agentTasks.stopTask`). */
export const stopHelper = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), helper: v.string() },
  returns: v.union(v.literal("stopped"), v.literal("ended"), v.literal("unknown")),
  handler: async (ctx, { internalKey, messageId, helper }) => {
    validateInternalKey(internalKey);
    const task = await ownHelper(ctx, messageId, helper);
    if (!task) return "unknown";
    // The step that stops can run twice.
    if (task.stoppedByAgent) return "stopped";
    if (!await isWorking(ctx, task)) return "ended";
    await stopWithWorkers(ctx, task, { byAgent: true });
    return "stopped";
  },
});

/** What the main agent wrote that this helper has not read, for its `turn`. The same turn gets the same again. */
export const readByHelper = mutation({
  args: { internalKey: v.string(), agentTaskId: v.id("agentTasks"), turn: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { internalKey, agentTaskId, turn }) => {
    validateInternalKey(internalKey);
    const task = await ctx.db.get("agentTasks", agentTaskId);
    return task ? (await readMail(ctx, task, "main", turn)).map(({ text }) => text) : [];
  },
});

/** The messages of one side that no turn before this one has read, marked as read by it. */
export const readMail = async (ctx: MutationCtx, task: Doc<"agentTasks">, from: "helper" | "main", turn: number) => {
  const mail = task.mail ?? [];
  const isNew = (message: (typeof mail)[number]) => message.from === from && (message.readInTurn ?? turn) === turn;
  if (mail.some((message) => isNew(message) && message.readInTurn === undefined)) {
    await ctx.db.patch("agentTasks", task._id, { mail: mail.map((message) => isNew(message) ? { ...message, readInTurn: turn } : message) });
  }
  return mail.filter(isNew);
};
