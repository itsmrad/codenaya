import { v } from "convex/values";

import { isFailedRunReply } from "../src/features/conversations/failed-run-reply";
import { LEAD_CHAT_STATES, MAX_LEAD_CHATS, MAX_LEAD_REPLY_CHARS, MAX_LEAD_TITLE, type LeadChatState } from "../src/features/conversations/lead-chat";
import { detectCredential } from "../src/features/integrations/credential-guard";
import { MAX_PROMPT_LENGTH } from "../src/lib/prompt-limit";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import { MAX_QUEUED_PER_PROJECT, waitingInProject } from "./waitingMessages";

/**
 * A lead chat plans and starts other chats. It never starts a run itself: each
 * task waits in the message queue, whose one route checks credits and limits,
 * and which starts one run after another (ADR 0020).
 */

const stateValidator = v.union(
  v.literal("waiting"), v.literal("paused"), v.literal("working"), v.literal("done"), v.literal("failed"), v.literal("stopped"),
);

/** The chats a lead started, oldest first, each with how it is doing now. */
async function startedChats(ctx: QueryCtx, leadId: Id<"conversations">) {
  const chats = await ctx.db
    .query("conversations")
    .withIndex("by_startedBy", (q) => q.eq("startedBy", leadId))
    .take(MAX_LEAD_CHATS);
  return await Promise.all(chats.map(async ({ _id, title }) => {
    const queued = await ctx.db
      .query("queuedMessages")
      .withIndex("by_conversationId_and_position", (q) => q.eq("conversationId", _id))
      .first();
    const last = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", _id))
      .order("desc")
      .first();
    let state: LeadChatState = "done";
    if (last?.status === "processing") state = "working";
    else if (queued) state = queued.paused === undefined ? "waiting" : "paused";
    else if (!last || last.status === "cancelled") state = "stopped";
    else if (isFailedRunReply(last.content)) state = "failed";
    const reply = last?.role === "assistant" && last.status !== "processing" ? last.content : "";
    return { conversationId: _id, title, state, reply };
  }));
}

/** Starts a lead chat. Only its owner can, and sets how many chats it may start in all. */
export const create = mutation({
  args: { projectId: v.id("projects"), title: v.string(), maxChats: v.number() },
  returns: v.id("conversations"),
  handler: async (ctx, { projectId, title, maxChats }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    if (!Number.isInteger(maxChats) || maxChats < 1 || maxChats > MAX_LEAD_CHATS) {
      throw appError("INVALID_ARGUMENT", `A lead chat can start 1 to ${MAX_LEAD_CHATS} chats.`);
    }
    return await ctx.db.insert("conversations", { projectId, title, updatedAt: Date.now(), lead: { maxChats, started: 0 } });
  },
});

/** The lead's limit and its chats, for its owner's screen. Null for any other chat. */
export const overview = query({
  args: { conversationId: v.id("conversations") },
  returns: v.union(v.null(), v.object({
    maxChats: v.number(),
    started: v.number(),
    chats: v.array(v.object({ conversationId: v.id("conversations"), title: v.string(), state: stateValidator })),
  })),
  handler: async (ctx, { conversationId }) => {
    const identity = await verifyAuth(ctx);
    const conversation = await ctx.db.get("conversations", conversationId);
    if (!conversation) return null;
    await getOwnedProject(ctx, conversation.projectId, identity.subject);
    if (!conversation.lead) return null;
    const chats = await startedChats(ctx, conversationId);
    return { ...conversation.lead, chats: chats.map(({ conversationId: id, title, state }) => ({ conversationId: id, title, state })) };
  },
});

// ─── The agent's tools ───

/** The lead chat of a reply whose run is going, or null. */
async function leadOf(ctx: QueryCtx, messageId: Id<"messages">) {
  const reply = await ctx.db.get("messages", messageId);
  if (reply?.status !== "processing") return null;
  const conversation = await ctx.db.get("conversations", reply.conversationId);
  return conversation?.lead ? { reply, conversation, lead: conversation.lead } : null;
}

/** What the lead's agent reads: its limit and each chat, with the start of its latest reply. Null in any other chat. */
export const forAgent = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.union(v.null(), v.object({
    left: v.number(),
    chats: v.array(v.object({ title: v.string(), state: v.string(), reply: v.string() })),
  })),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const found = await leadOf(ctx, messageId);
    if (!found) return null;
    const chats = await startedChats(ctx, found.conversation._id);
    return {
      left: found.lead.maxChats - found.lead.started,
      chats: chats.map(({ title, state, reply }) => ({ title, state: LEAD_CHAT_STATES[state], reply: reply.slice(0, MAX_LEAD_REPLY_CHARS) })),
    };
  },
});

/**
 * Starts one chat whose task waits for the lead's own run to end. A title the
 * same reply started already is that chat, so a repeated call starts nothing twice.
 */
export const startChat = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), title: v.string(), task: v.string() },
  returns: v.union(v.object({ conversationId: v.id("conversations"), left: v.number() }), v.object({ refused: v.string() })),
  handler: async (ctx, { internalKey, messageId, ...text }) => {
    validateInternalKey(internalKey);
    const title = text.title.trim();
    const task = text.task.trim();
    if (!title || title.length > MAX_LEAD_TITLE) return { refused: `A title needs 1 to ${MAX_LEAD_TITLE} characters.` };
    if (!task || task.length > MAX_PROMPT_LENGTH) return { refused: `A task needs 1 to ${MAX_PROMPT_LENGTH} characters.` };
    if (detectCredential(`${title}\n${task}`).detected) return { refused: "The task holds something that looks like a password or key. Name the environment variable instead." };
    const found = await leadOf(ctx, messageId);
    if (!found) return { refused: "This chat can't start other chats, or its run has ended." };
    const { reply: { runModel }, conversation: { _id: leadId, projectId }, lead } = found;

    const before = await ctx.db
      .query("conversations")
      .withIndex("by_startedBy", (q) => q.eq("startedBy", leadId))
      .take(MAX_LEAD_CHATS);
    const same = before.find((chat) => chat.startedByReply === messageId && chat.title === title);
    if (same) return { conversationId: same._id, left: lead.maxChats - lead.started };

    if (lead.started >= lead.maxChats) return { refused: `The user allowed ${lead.maxChats} chats, and all of them are started.` };
    const waiting = await waitingInProject(ctx, projectId);
    if (waiting.length >= MAX_QUEUED_PER_PROJECT) return { refused: "Too many messages are waiting in this project." };

    const conversationId = await ctx.db.insert("conversations", {
      projectId, title, updatedAt: Date.now(), startedBy: leadId, startedByReply: messageId,
    });
    await ctx.db.insert("queuedMessages", {
      projectId, conversationId, content: task, version: 0,
      // The model the user picked for the lead, so a run on their own key stays on it.
      ...(runModel ? { model: { modelId: runModel.modelId, ...(runModel.keyId ? { keyId: runModel.keyId } : {}) } } : {}),
      // After everything the user sent before, and after the lead's earlier tasks.
      position: Math.max(Date.now(), ...waiting.map(({ position }) => position + 1)),
    });
    const started = lead.started + 1;
    await ctx.db.patch("conversations", leadId, { lead: { ...lead, started } });
    return { conversationId, left: lead.maxChats - started };
  },
});
