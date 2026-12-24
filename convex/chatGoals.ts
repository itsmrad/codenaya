import { v } from "convex/values";

import {
  type GoalEnding, type GoalLimits, GOAL_STOPS, MAX_GOAL_LENGTH, MAX_REMAINING_LENGTH, areGoalLimits, decideGoal, goalRoundMessage,
} from "../src/features/conversations/goal";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { creditsOfRun } from "./credits";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";

/**
 * "Work until a goal is reached". Every round is an ordinary message of the
 * queue (ADR 0020), so a round passes the same checks as one the user sends.
 * `messageQueue.send` starts a goal with its first message, and `endRun` asks
 * `endGoalRound` what follows. While a goal is active, its round either runs or
 * waits in the queue, so whatever stops those stops the goal.
 */

/** Where a goal's round waits: after everything the user sends. A project has one at most. */
const GOAL_POSITION = Number.MAX_SAFE_INTEGER;

/** The project's goal that goes on by itself, if there is one. */
export const activeGoal = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("chatGoals")
    .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId).eq("status", "active"))
    .first();

/** Creates a goal for the message that is about to start or wait. The caller checked the owner and `activeGoal`. */
export async function startGoal(ctx: MutationCtx, { conversation, ownerId, text, model, limits }: {
  conversation: Doc<"conversations">;
  ownerId: string;
  text: string;
  model: Doc<"chatGoals">["model"];
  limits: GoalLimits;
}) {
  if (conversation.botId) throw appError("INVALID_ARGUMENT", "A bot's conversation can't have a goal.");
  if (!text.trim() || text.length > MAX_GOAL_LENGTH || !areGoalLimits(limits)) {
    throw appError("INVALID_ARGUMENT", "This goal or its limits aren't valid.");
  }
  return await ctx.db.insert("chatGoals", {
    projectId: conversation.projectId, conversationId: conversation._id, ownerId, text,
    maxRounds: limits.maxRounds, maxCredits: limits.maxCredits,
    ...(model ? { model } : {}),
    status: "active", round: 1, creditsUsed: 0, idleRounds: 0, updatedAt: Date.now(),
  });
}

/** Puts a goal's round behind everything the user has waiting. */
export const queueGoalRound = (
  ctx: MutationCtx,
  { _id, projectId, conversationId, model }: Pick<Doc<"chatGoals">, "_id" | "projectId" | "conversationId" | "model">,
  content: string,
) =>
  ctx.db.insert("queuedMessages", {
    projectId, conversationId, content, goalId: _id, position: GOAL_POSITION, version: 0, ...(model ? { model } : {}),
  });

/** Ends a goal and takes back its waiting round. A round that is going finishes. */
export async function stopGoal(ctx: MutationCtx, goalId: Id<"chatGoals">, endReason: string) {
  const goal = await ctx.db.get("chatGoals", goalId);
  if (goal?.status !== "active") return;
  await ctx.db.patch("chatGoals", goalId, { status: "stopped", endReason, updatedAt: Date.now() });
  const waiting = await ctx.db
    .query("queuedMessages")
    .withIndex("by_conversationId_and_position", (q) => q.eq("conversationId", goal.conversationId).eq("position", GOAL_POSITION))
    .unique();
  if (waiting) await ctx.db.delete("queuedMessages", waiting._id);
}

/**
 * Settles a goal's round as its reply ends, after its credits are known. True
 * when the next round now waits: then this ending pauses nothing.
 */
export async function endGoalRound(ctx: MutationCtx, message: Doc<"messages">, ending: Omit<GoalEnding, "met">) {
  const goal = message.goalId && (await ctx.db.get("chatGoals", message.goalId));
  if (!goal) return false;
  const creditsUsed = goal.creditsUsed + ((await creditsOfRun(ctx, message._id, goal.ownerId)) ?? 0);
  if (goal.status !== "active") {
    await ctx.db.patch("chatGoals", goal._id, { creditsUsed });
    return false;
  }
  const report = goal.report?.messageId === message._id ? goal.report : undefined;
  const decision = decideGoal(
    { ...goal, creditsUsed, buildFailed: goal.buildFailed ?? false },
    { ...ending, met: report?.met ?? false },
  );
  const { maxRounds } = goal;
  const goesOn = decision.status === "active";
  const round = goesOn ? goal.round + 1 : goal.round;
  await ctx.db.patch("chatGoals", goal._id, { ...decision, creditsUsed, round, updatedAt: Date.now() });
  if (goesOn) {
    await queueGoalRound(ctx, goal, goalRoundMessage({
      round, maxRounds, remaining: report?.remaining, buildFailed: decision.buildFailed,
    }));
  }
  return goesOn;
}

// ─── The agent ───

/** The goal the run of `messageId` works on, or null when it is no goal's round. */
export const getForRun = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.union(v.null(), v.object({
    text: v.string(), round: v.number(), maxRounds: v.number(), creditsLeft: v.number(),
    askedEnvVars: v.optional(v.array(v.string())),
  })),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    const goal = message?.goalId && (await ctx.db.get("chatGoals", message.goalId));
    if (!goal) return null;
    const { text, round, maxRounds, maxCredits, creditsUsed, askedEnvVars } = goal;
    return { text, round, maxRounds, creditsLeft: Math.max(0, maxCredits - creditsUsed), ...(askedEnvVars ? { askedEnvVars } : {}) };
  },
});

/** What the agent found when it checked the goal. The last one of a run counts, once that run ends well. */
export const report = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), met: v.boolean(), remaining: v.string() },
  returns: v.null(),
  handler: async (ctx, { internalKey, messageId, met, remaining }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (message?.status !== "processing" || !message.goalId) return null;
    await ctx.db.patch("chatGoals", message.goalId, {
      report: { messageId, met, remaining: remaining.trim().slice(0, MAX_REMAINING_LENGTH) },
    });
    return null;
  },
});

// ─── The chat ───

/** A conversation's newest goal, also after it ended. */
export const latest = query({
  args: { conversationId: v.id("conversations") },
  returns: v.union(v.null(), v.object({
    _id: v.id("chatGoals"),
    text: v.string(),
    status: v.union(v.literal("active"), v.literal("reached"), v.literal("stopped")),
    endReason: v.optional(v.string()),
    round: v.number(),
    maxRounds: v.number(),
    creditsUsed: v.number(),
    maxCredits: v.number(),
    /** On the user's own key, where credits aren't counted. */
    ownKey: v.boolean(),
    updatedAt: v.number(),
  })),
  handler: async (ctx, { conversationId }) => {
    const identity = await verifyAuth(ctx);
    const conversation = await ctx.db.get("conversations", conversationId);
    // Deleted, maybe while another tab shows it.
    if (!conversation) return null;
    await getOwnedProject(ctx, conversation.projectId, identity.subject);
    const goal = await ctx.db
      .query("chatGoals")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversationId))
      .order("desc")
      .first();
    if (!goal) return null;
    const { _id, text, status, endReason, round, maxRounds, creditsUsed, maxCredits, model, updatedAt } = goal;
    return { _id, text, status, endReason, round, maxRounds, creditsUsed, maxCredits, ownKey: Boolean(model?.keyId), updatedAt };
  },
});

/** "Stop goal": the round that is going finishes, and no other starts. */
export const stop = mutation({
  args: { goalId: v.id("chatGoals") },
  returns: v.null(),
  handler: async (ctx, { goalId }) => {
    const identity = await verifyAuth(ctx);
    const goal = await ctx.db.get("chatGoals", goalId);
    if (!goal) throw appError("NOT_FOUND", "Goal not found");
    await getOwnedProject(ctx, goal.projectId, identity.subject);
    await stopGoal(ctx, goalId, GOAL_STOPS.user);
    return null;
  },
});
