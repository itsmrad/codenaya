import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";

import { verifyAuth } from "./auth";
import { withImageUrls } from "./chatImages";
import { runningAgent } from "./checkpoints";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { readRun } from "./messageSteps";
import { getOwnedProject } from "./projects";
import { messageStepValidator } from "./schema";
import { DEFAULT_CONVERSATION_TITLE } from "../src/features/conversations/constants";
import { MAX_RECENT_CHATS, orderRecentChats, recentChatStatus } from "../src/features/conversations/recent-chats";

/** Newest conversations listed per project (#53). */
const MAX_CONVERSATIONS_LISTED = 200;

/** Newest messages shown in one conversation (#53). */
const MAX_MESSAGES_LISTED = 500;

/** Most requests `olderRequests` returns as agent context. */
const MAX_OLDER_REQUESTS = 50;

/** Last edited projects `listRecent` reads, and those of them it takes chats from. */
const MAX_RECENT_PROJECTS_READ = 30;
const MAX_RECENT_PROJECTS = 10;
/** Newest waiting questions it reads; a run waits on one at a time. */
const MAX_RECENT_APPROVALS = 20;
/** Replies being written in one project: one of a person, and its bots'. */
const MAX_RUNNING_REPLIES = 10;
/** Paused messages it reads per project, only for which chat they are in. */
const MAX_PAUSED_READ = 10;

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
 * The dashboard's recent chats, those that need the owner first (see
 * recent-chats.ts). Left out: a bot's chats, archived ones and untouched new ones.
 * Runs again when one of these chats, or a run, question or paused message in
 * its project, starts or ends: never while a reply is written, whose steps and
 * text have their own tables. A query isn't rerun as time passes, so the page
 * decides when a question has expired.
 * shortcut: a chat doesn't mark its project edited, so one in a project outside
 * the last edited ones is missed; put the owner on `conversations` if that shows up.
 */
export const listRecent = query({
  args: {},
  returns: v.array(
    v.object({
      conversationId: v.id("conversations"),
      projectId: v.id("projects"),
      title: v.string(),
      projectName: v.string(),
      updatedAt: v.number(),
      running: v.boolean(),
      paused: v.boolean(),
      approvalExpiresAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const { subject: ownerId } = await verifyAuth(ctx);
    const isListed = (project: Doc<"projects">) =>
      project.ownerId === ownerId && project.deletingAt === undefined && project.archivedAt === undefined;

    const approvals = await ctx.db
      .query("mcpApprovals")
      .withIndex("by_owner_and_status", (q) => q.eq("ownerId", ownerId).eq("status", "pending"))
      .order("desc")
      .take(MAX_RECENT_APPROVALS);
    const lastEdited = await ctx.db
      .query("projects")
      .withIndex("by_ownerId_and_updatedAt", (q) => q.eq("ownerId", ownerId))
      .order("desc")
      .take(MAX_RECENT_PROJECTS_READ);
    const projects = lastEdited.filter(isListed).slice(0, MAX_RECENT_PROJECTS);
    // A run waiting for an answer doesn't edit its project.
    for (const projectId of new Set(approvals.map((approval) => approval.projectId))) {
      if (projects.some(({ _id }) => _id === projectId)) continue;
      const project = await ctx.db.get("projects", projectId);
      if (project && isListed(project)) projects.push(project);
    }

    const chats = await Promise.all(
      projects.map(async ({ _id: projectId, name: projectName }) => {
        const conversations = await ctx.db
          .query("conversations")
          .withIndex("by_projectId_and_botId_and_archivedAt_and_updatedAt", (q) =>
            q.eq("projectId", projectId).eq("botId", undefined).eq("archivedAt", undefined),
          )
          .order("desc")
          .take(MAX_RECENT_CHATS);
        // Still empty: a reply gets its text when it ends.
        const replies = await ctx.db
          .query("messages")
          .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", "processing"))
          .take(MAX_RUNNING_REPLIES);
        const paused = await ctx.db
          .query("queuedMessages")
          .withIndex("by_projectId_and_paused_and_position", (q) => q.eq("projectId", projectId).gt("paused", undefined))
          .take(MAX_PAUSED_READ);
        return conversations.map(({ _id: conversationId, title, updatedAt }) => {
          const running = replies.filter((reply) => reply.conversationId === conversationId);
          const approval = approvals.find(({ messageId }) => running.some(({ _id }) => _id === messageId));
          return {
            conversationId,
            projectId,
            title,
            projectName,
            updatedAt,
            running: running.length > 0,
            paused: paused.some((message) => message.conversationId === conversationId),
            approvalExpiresAt: approval?.expiresAt,
          };
        });
      }),
    );
    // At 0 every question still waits; the page drops the expired ones.
    return orderRecentChats(
      chats.flat().filter((chat) => chat.title !== DEFAULT_CONVERSATION_TITLE || recentChatStatus(chat, 0) !== "idle"),
      0,
    ).slice(0, MAX_RECENT_CHATS);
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
      .withIndex("by_conversationId_and_replacedAt", (q) =>
        q.eq("conversationId", args.conversationId).eq("replacedAt", undefined)
      )
      .order("desc")
      .take(MAX_MESSAGES_LISTED);

    return await withImageUrls(ctx, inReadingOrder(messages.reverse()));
  },
});

/**
 * The user's newest requests created before `before`, oldest first, for the
 * agent's memory of what its recent messages no longer hold. Replaced ones are left out.
 */
export const olderRequests = query({
  args: {
    internalKey: v.string(),
    conversationId: v.id("conversations"),
    before: v.number(),
  },
  returns: v.array(v.object({
    _id: v.id("messages"),
    _creationTime: v.number(),
    content: v.string(),
    steeredInto: v.optional(v.id("messages")),
  })),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const requests = await ctx.db
      .query("messages")
      .withIndex("by_conversationId_and_role_and_replacedAt", (q) =>
        q
          .eq("conversationId", args.conversationId)
          .eq("role", "user")
          .eq("replacedAt", undefined)
          .lt("_creationTime", args.before)
      )
      .order("desc")
      .take(MAX_OLDER_REQUESTS);
    return requests
      .reverse()
      .map(({ _id, _creationTime, content, steeredInto }) => ({ _id, _creationTime, content, steeredInto }));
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
