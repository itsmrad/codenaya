import { v } from "convex/values";

import {
  CODE_TTL_MS,
  DAILY_LIMITS,
  DEFAULT_DAILY_LIMIT,
  REPLY_WINDOW_MS,
} from "../src/features/chat-apps/limits";
import { answerText, isSlackResponseUrl, postToSlack } from "../src/features/chat-apps/slack";
import { DEFAULT_CONVERSATION_TITLE } from "../src/features/conversations/constants";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { assertNotDeleted } from "./feedback";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";

/**
 * Starting work from a Slack slash command. A person links their Slack account
 * with a one-time code, picks a project and a daily limit, and each command
 * opens a chat there. The run itself goes through the normal send.
 */

/** Longest Slack user or team name stored. */
const MAX_NAME = 80;

/** Far above the requests one person can have open: they go after 30 minutes. */
const MAX_REQUESTS_DELETED = 100;

const outcomeValidator = v.union(v.literal("ok"), v.literal("error"), v.literal("cancelled"));

const linkOf = (ctx: QueryCtx, userId: string) =>
  ctx.db
    .query("chatAppLinks")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();

const linkOfSlackUser = (ctx: QueryCtx, teamId: string, slackUserId: string) =>
  ctx.db
    .query("chatAppLinks")
    .withIndex("by_teamId_and_slackUserId", (q) => q.eq("teamId", teamId).eq("slackUserId", slackUserId))
    .unique();

/** The last command that went into the chat: one after a refusal takes the same chat. */
const requestOf = (ctx: QueryCtx, conversationId: Id<"conversations">) =>
  ctx.db
    .query("chatAppRequests")
    .withIndex("by_conversationId", (q) => q.eq("conversationId", conversationId))
    .order("desc")
    .first();

/** Whether anything was sent in the chat, or waits to be. */
const hasMessages = async (ctx: QueryCtx, conversationId: Id<"conversations">) =>
  (await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .first()) !== null ||
  (await ctx.db
    .query("queuedMessages")
    .withIndex("by_conversationId_and_position", (q) => q.eq("conversationId", conversationId))
    .first()) !== null;

const today = () => new Date().toISOString().slice(0, 10);

// ─── The settings card ───

/** The signed-in user's connected Slack account, or null. */
export const get = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      teamName: v.string(),
      slackUserName: v.string(),
      projectId: v.union(v.id("projects"), v.null()),
      dailyLimit: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    const link = await linkOf(ctx, identity.subject);
    if (!link?.slackUserId) return null;
    const { teamName = "", slackUserName = "", projectId = null, dailyLimit } = link;
    return { teamName, slackUserName, projectId, dailyLimit };
  },
});

export const update = mutation({
  args: { projectId: v.optional(v.id("projects")), dailyLimit: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { projectId, dailyLimit }) => {
    const identity = await verifyAuth(ctx);
    const link = await linkOf(ctx, identity.subject);
    if (!link?.slackUserId) throw appError("NOT_FOUND", "Slack isn't connected.");
    if (projectId) await getOwnedProject(ctx, projectId, identity.subject);
    if (dailyLimit !== undefined && !DAILY_LIMITS.some((limit) => limit === dailyLimit)) {
      throw appError("INVALID_ARGUMENT", "Pick one of the limits in the list.");
    }
    await ctx.db.patch("chatAppLinks", link._id, {
      ...(projectId ? { projectId } : {}),
      ...(dailyLimit === undefined ? {} : { dailyLimit }),
    });
    return null;
  },
});

/** Takes the Slack account off. Runs that are going finish, but their answers stay in Codenaya. */
export const disconnect = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    const link = await linkOf(ctx, identity.subject);
    if (link) await ctx.db.delete("chatAppLinks", link._id);
    const requests = await ctx.db
      .query("chatAppRequests")
      .withIndex("by_userId", (q) => q.eq("userId", identity.subject))
      .take(MAX_REQUESTS_DELETED);
    for (const { _id } of requests) await ctx.db.delete("chatAppRequests", _id);
    return null;
  },
});

// ─── Server ───

/** Stores the hash of a new connect code. It replaces the user's last one. */
export const saveCode = mutation({
  args: { internalKey: v.string(), userId: v.string(), codeHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { internalKey, userId, codeHash }) => {
    validateInternalKey(internalKey);
    await assertNotDeleted(ctx, userId);
    const code = { codeHash, codeExpiresAt: Date.now() + CODE_TTL_MS };
    const link = await linkOf(ctx, userId);
    if (link) await ctx.db.patch("chatAppLinks", link._id, code);
    else await ctx.db.insert("chatAppLinks", { userId, dailyLimit: DEFAULT_DAILY_LIMIT, ...code });
    return null;
  },
});

/** Uses a connect code up. False for one that is wrong, used or too old. */
export const connect = mutation({
  args: {
    internalKey: v.string(),
    codeHash: v.string(),
    teamId: v.string(),
    teamName: v.string(),
    slackUserId: v.string(),
    slackUserName: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, codeHash, teamId, teamName, slackUserId, slackUserName }) => {
    validateInternalKey(internalKey);
    const link = await ctx.db
      .query("chatAppLinks")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .unique();
    if (!link || (link.codeExpiresAt ?? 0) <= Date.now()) return false;
    // A Slack account starts work for one Codenaya account: the one it was connected to last.
    const previous = await linkOfSlackUser(ctx, teamId, slackUserId);
    if (previous && previous._id !== link._id) await ctx.db.delete("chatAppLinks", previous._id);
    await ctx.db.patch("chatAppLinks", link._id, {
      codeHash: undefined,
      codeExpiresAt: undefined,
      teamId,
      teamName: teamName.slice(0, MAX_NAME),
      slackUserId,
      slackUserName: slackUserName.slice(0, MAX_NAME),
    });
    return true;
  },
});

/**
 * Takes a command: one per `requestHash`, within the day's limit, into a new
 * chat of the linked project. All in one transaction, so neither a command
 * delivered twice nor two at once get past it.
 */
export const claim = mutation({
  args: {
    internalKey: v.string(),
    teamId: v.string(),
    slackUserId: v.string(),
    requestHash: v.string(),
    responseUrl: v.string(),
    appUrl: v.string(),
  },
  returns: v.union(
    v.object({ state: v.union(v.literal("unlinked"), v.literal("repeated"), v.literal("no_project")) }),
    v.object({ state: v.literal("limit"), dailyLimit: v.number() }),
    v.object({
      state: v.literal("claimed"),
      userId: v.string(),
      conversationId: v.id("conversations"),
      projectName: v.string(),
      projectUrl: v.string(),
      // The user's default model. Left out, the platform's default runs.
      model: v.optional(v.object({ keyId: v.optional(v.string()), modelId: v.string() })),
    }),
  ),
  handler: async (ctx, { internalKey, teamId, slackUserId, requestHash, responseUrl, appUrl }) => {
    validateInternalKey(internalKey);
    if (!isSlackResponseUrl(responseUrl)) throw appError("INVALID_ARGUMENT", "Not a Slack response URL");
    const repeated = await ctx.db
      .query("chatAppRequests")
      .withIndex("by_requestHash", (q) => q.eq("requestHash", requestHash))
      .unique();
    if (repeated) return { state: "repeated" as const };
    const link = await linkOfSlackUser(ctx, teamId, slackUserId);
    if (!link) return { state: "unlinked" as const };

    const { userId, dailyLimit } = link;
    const project = link.projectId && (await ctx.db.get("projects", link.projectId));
    if (!project || project.ownerId !== userId || project.deletingAt !== undefined || project.archivedAt !== undefined) {
      return { state: "no_project" as const };
    }
    const day = today();
    const used = link.day === day ? (link.used ?? 0) : 0;
    if (used >= dailyLimit) return { state: "limit" as const, dailyLimit };
    const unused = link.unusedConversationId && (await ctx.db.get("conversations", link.unusedConversationId));
    const conversationId = unused?.projectId === project._id && !(await hasMessages(ctx, unused._id))
      ? unused._id
      : await ctx.db.insert("conversations", {
          projectId: project._id, title: DEFAULT_CONVERSATION_TITLE, updatedAt: Date.now(),
        });
    await ctx.db.patch("chatAppLinks", link._id, { day, used: used + 1, unusedConversationId: undefined });

    const projectUrl = `${appUrl}/projects/${project._id}`;
    const requestId = await ctx.db.insert("chatAppRequests", { userId, requestHash, conversationId, responseUrl, projectUrl });
    await ctx.scheduler.runAfter(REPLY_WINDOW_MS, internal.chatApps.expireRequest, { requestId });

    const preferences = await ctx.db
      .query("userAiPreferences")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    return {
      state: "claimed" as const, userId, conversationId, projectName: project.name, projectUrl,
      ...(preferences ? { model: { keyId: preferences.defaultKeyId, modelId: preferences.defaultModelId } } : {}),
    };
  },
});

/**
 * Undoes a claim whose send was refused: the day gets its request back, and the
 * next request takes the empty chat. False when the message was sent after all, because then the
 * run's end answers in Slack. The row stays, so the same command can't start again.
 */
export const giveBack = mutation({
  args: { internalKey: v.string(), conversationId: v.id("conversations") },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, conversationId }) => {
    validateInternalKey(internalKey);
    const request = await requestOf(ctx, conversationId);
    if (!request?.responseUrl) return false;
    if (await hasMessages(ctx, conversationId)) return false;
    await ctx.db.patch("chatAppRequests", request._id, { responseUrl: undefined });
    const link = await linkOf(ctx, request.userId);
    if (link) {
      await ctx.db.patch("chatAppLinks", link._id, {
        // Not deleted: it may be open on the person's screen.
        unusedConversationId: conversationId,
        ...(link.day === today() && link.used ? { used: link.used - 1 } : {}),
      });
    }
    return true;
  },
});

// ─── The answer ───

/** `endRun` calls this for every reply: the first to end in a chat a command opened is its answer. */
export async function answerChatApp(
  ctx: MutationCtx,
  { _id, conversationId }: Doc<"messages">,
  outcome: "ok" | "error" | "cancelled",
) {
  const request = await requestOf(ctx, conversationId);
  if (!request?.responseUrl) return;
  // Ids only: a scheduled function's arguments are kept for days.
  await ctx.scheduler.runAfter(0, internal.chatApps.sendAnswer, { requestId: request._id, messageId: _id, outcome });
}

export const sendAnswer = internalAction({
  args: { requestId: v.id("chatAppRequests"), messageId: v.id("messages"), outcome: outcomeValidator },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const answer: { responseUrl: string; text: string } | null = await ctx.runMutation(internal.chatApps.takeAnswer, args);
    if (answer && !(await postToSlack(answer.responseUrl, answer.text))) {
      console.warn("[chat-apps] Slack did not take an answer", { messageId: args.messageId });
    }
    return null;
  },
});

/** Hands out the response URL once and forgets it. */
export const takeAnswer = internalMutation({
  args: { requestId: v.id("chatAppRequests"), messageId: v.id("messages"), outcome: outcomeValidator },
  returns: v.union(v.null(), v.object({ responseUrl: v.string(), text: v.string() })),
  handler: async (ctx, { requestId, messageId, outcome }) => {
    const request = await ctx.db.get("chatAppRequests", requestId);
    const message = await ctx.db.get("messages", messageId);
    if (!request?.responseUrl || !message) return null;
    await ctx.db.patch("chatAppRequests", requestId, { responseUrl: undefined });
    return { responseUrl: request.responseUrl, text: answerText(outcome, message.content, request.projectUrl) };
  },
});

export const expireRequest = internalMutation({
  args: { requestId: v.id("chatAppRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    if (await ctx.db.get("chatAppRequests", requestId)) await ctx.db.delete("chatAppRequests", requestId);
    return null;
  },
});
