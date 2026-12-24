import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";

import { verifyAuth } from "./auth";
import { withImageUrls } from "./chatImages";
import { runningAgent } from "./checkpoints";
import { appError } from "./errors";
import { readRun } from "./messageSteps";
import { getOwnedProject } from "./projects";
import { messageStepValidator } from "./schema";

/** Newest conversations listed per project (#53). */
const MAX_CONVERSATIONS_LISTED = 200;

/** Newest messages shown in one conversation (#53). */
const MAX_MESSAGES_LISTED = 500;

/** The conversation, when `ownerId` owns its project. */
const getOwnedConversation = async (
  ctx: QueryCtx,
  id: Id<"conversations">,
  ownerId: string,
) => {
  const conversation = await ctx.db.get("conversations", id);
  // Conversations are only deleted with their project, so this reads as "gone".
  if (!conversation) {
    throw appError("NOT_FOUND", "Conversation not found");
  }
  await getOwnedProject(ctx, conversation.projectId, ownerId);
  return conversation;
};

export const create = mutation({
  args: {
    projectId: v.id("projects"),
    title: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const conversationId = await ctx.db.insert("conversations", {
      projectId: args.projectId,
      title: args.title,
      updatedAt: Date.now(),
    });

    return conversationId;
  },
});

export const getById = query({
  args: {
    id: v.id("conversations"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    return await getOwnedConversation(ctx, args.id, identity.subject);
  },
});

/** The user's own chats, newest first. A bot's conversations are left out: the newest one opens by default. */
export const getByProject = query({
  args: {
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    await getOwnedProject(ctx, args.projectId, identity.subject);

    return await ctx.db
      .query("conversations")
      .withIndex("by_projectId_and_botId", (q) => q.eq("projectId", args.projectId).eq("botId", undefined))
      .order("desc")
      .take(MAX_CONVERSATIONS_LISTED);
  },
});

/**
 * Requests before their reply, also those sent while it was written (ADR 0020),
 * so a client that doesn't know them still finds the reply last.
 */
const inReadingOrder = (messages: Doc<"messages">[]) => {
  const steers = messages.filter(({ steeredInto }) => steeredInto);
  if (steers.length === 0) return messages;
  return messages.flatMap((message) =>
    message.steeredInto ? [] : [...steers.filter(({ steeredInto }) => steeredInto === message._id), message]);
};

export const getMessages = query({
  args: {
    conversationId: v.id("conversations"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    await getOwnedConversation(ctx, args.conversationId, identity.subject);

    const messages = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId)
      )
      .order("desc")
      .take(MAX_MESSAGES_LISTED);

    return await withImageUrls(ctx, inReadingOrder(messages.reverse()));
  },
});

/**
 * The project's in-flight agent run with its live steps, or null when none is
 * running. Re-sent on every step, so a reader that only needs to know whether a
 * run is going uses `getRunState`. `firstBuild`: the project was seeded at
 * creation and no run has written files yet (#338), which package.json can't tell.
 */
export const getActiveRun = query({
  args: {
    projectId: v.id("projects"),
  },
  returns: v.union(
    v.object({
      messageId: v.id("messages"),
      steps: v.array(messageStepValidator),
      firstBuild: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const project = await getOwnedProject(ctx, args.projectId, identity.subject);

    const message = await ctx.db
      .query("messages")
      .withIndex("by_project_status", (q) =>
        q.eq("projectId", args.projectId).eq("status", "processing")
      )
      .order("desc")
      .first();
    if (!message) return null;

    const { steps = [] } = await readRun(ctx, message);
    return { messageId: message._id, steps, firstBuild: project.firstBuildPending === true };
  },
});

/** Whether a run is going and is a bot's, and whether the first build is pending, for the IDE shell. Steps don't change it. */
export const getRunState = query({
  args: {
    projectId: v.id("projects"),
  },
  returns: v.object({ isRunning: v.boolean(), byBot: v.boolean(), firstBuild: v.boolean() }),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, args.projectId, identity.subject);
    const run = await runningAgent(ctx, project._id);
    return {
      isRunning: run !== null,
      byBot: run !== null && (await ctx.db.get("conversations", run.conversationId))?.botId !== undefined,
      firstBuild: project.firstBuildPending === true,
    };
  },
});
