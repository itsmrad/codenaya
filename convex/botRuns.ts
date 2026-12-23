import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordRunStarted } from "./activationEvents";
import { closeRun, finishRun } from "./botRunEnd";
import { getOwnedBot } from "./bots";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { endRun as endMessage } from "./runEndings";
import schema, { botFieldsValidator, botRunStoppedByValidator, runModelValidator } from "./schema";
import {
  DEDUPE_KEY_MAX_LENGTH,
  MAX_BOT_DEPTH,
  MAX_PARALLEL_RUNS_PER_OWNER,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_RUNS_PER_CHAIN,
  RUN_START_TIMEOUT_MS,
} from "../src/features/bots/limits";
import { BOT_REFUSALS, type BotRefusal } from "../src/features/bots/refusals";

/**
 * The bookkeeping of bot runs (ADR 0017). `admitBotRun` is the only way a run
 * row is created, so every limit is enforced there. `startBotRun` (Next) starts
 * the agent run; a stop here also cancels the run's message.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Off unless the deployment sets BOTS_ENABLED to "true". */
export const botsEnabled = () => process.env.BOTS_ENABLED?.trim() === "true";

// ─── Admission ───

const refuse = (reason: BotRefusal) => ({
  admitted: false as const,
  reason,
  message: BOT_REFUSALS[reason],
});

/**
 * Decides whether a bot may run now and, if so, records the run. One mutation,
 * so of two starts at the same moment the second sees the first one's row.
 *
 * The caller names the owner it acts for: the signed-in user for a manual
 * start, the bot row's `ownerId` otherwise, never an id from an event payload.
 * `existing: true` means this key was admitted before; that run may be over, or
 * still without a message (no `messageId`) because its first start didn't get that far.
 */
export const admitBotRun = mutation({
  args: {
    internalKey: v.string(),
    botId: v.string(),
    ownerId: v.string(),
    dedupeKey: v.string(),
    /** The run handing work to this one. */
    parentRunId: v.optional(v.id("botRuns")),
  },
  returns: v.union(
    schema.tables.botRuns.validator.pick("status", "messageId", "error").extend({
      admitted: v.literal(true),
      runId: v.id("botRuns"),
      existing: v.boolean(),
      /** The bot's pick, not yet checked. */
      model: botFieldsValidator.fields.model,
    }),
    v.object({
      admitted: v.literal(false),
      reason: v.union(
        v.literal("bots_off"),
        v.literal("bot_disabled"),
        v.literal("other_project"),
        v.literal("depth_limit"),
        v.literal("chain_limit"),
        v.literal("chain_stopped"),
        v.literal("owner_busy"),
        v.literal("project_busy"),
        v.literal("daily_runs"),
        v.literal("daily_credits"),
      ),
      message: v.string(),
    }),
  ),
  handler: async (ctx, { internalKey, ownerId, dedupeKey, parentRunId, ...args }) => {
    validateInternalKey(internalKey);
    const { bot } = await getOwnedBot(ctx, args.botId, ownerId);
    const botId = bot._id;
    if (dedupeKey.length < 1 || dedupeKey.length > DEDUPE_KEY_MAX_LENGTH) {
      throw appError("INVALID_ARGUMENT", `The dedupe key must be 1-${DEDUPE_KEY_MAX_LENGTH} characters`);
    }

    // First, so a retry gets its run back whatever has changed since.
    const existing = await ctx.db
      .query("botRuns")
      .withIndex("by_botId_and_dedupeKey", (q) => q.eq("botId", botId).eq("dedupeKey", dedupeKey))
      .unique();
    if (existing) {
      const { _id: runId, status, messageId, error } = existing;
      return { admitted: true as const, runId, existing: true, status, messageId, error, model: bot.model };
    }

    if (!botsEnabled()) return refuse("bots_off");
    if (!bot.enabled) return refuse("bot_disabled");

    const parent = parentRunId && (await getOwnedRun(ctx, parentRunId, ownerId));
    const depth = parent ? parent.depth + 1 : 0;
    if (parent) {
      if (parent.projectId !== bot.projectId) return refuse("other_project");
      const chain = await chainOf(ctx, parent);
      if (chain.some((run) => run.status === "stopped")) return refuse("chain_stopped");
      if (depth > MAX_BOT_DEPTH) return refuse("depth_limit");
      if (chain.length >= MAX_RUNS_PER_CHAIN) return refuse("chain_limit");
    }

    if ((await runningOfOwner(ctx, ownerId)).length >= MAX_PARALLEL_RUNS_PER_OWNER) {
      return refuse("owner_busy");
    }
    const processing = await ctx.db
      .query("messages")
      .withIndex("by_project_status", (q) => q.eq("projectId", bot.projectId).eq("status", "processing"))
      .first();
    // An admitted run has no message yet, so its own row counts too.
    if (processing || (await runningInProject(ctx, bot.projectId)).length > 0) {
      return refuse("project_busy");
    }

    const now = Date.now();
    const today = await ctx.db
      .query("botRuns")
      .withIndex("by_botId", (q) => q.eq("botId", botId).gte("_creationTime", now - (now % DAY_MS)))
      .take(MAX_RUNS_PER_BOT_PER_DAY);
    if (today.length === MAX_RUNS_PER_BOT_PER_DAY) return refuse("daily_runs");
    const reserved = today.reduce((sum, run) => sum + run.reservedCredits, 0);
    if (reserved + bot.creditsPerRun > bot.creditsPerDay) return refuse("daily_credits");

    const runId = await ctx.db.insert("botRuns", {
      botId,
      botName: bot.name,
      projectId: bot.projectId,
      ownerId,
      dedupeKey,
      ...(parent ? { parentRunId: parent._id, rootRunId: parent.rootRunId ?? parent._id } : {}),
      depth,
      status: "running",
      reservedCredits: bot.creditsPerRun,
    });
    // A starter that dies before the run has a message would block the project for good.
    await ctx.scheduler.runAfter(RUN_START_TIMEOUT_MS, internal.botRuns.closeUnstarted, { runId });
    return { admitted: true as const, runId, existing: false, status: "running" as const, model: bot.model };
  },
});

/** Fails a run that still has no message `RUN_START_TIMEOUT_MS` after its admission. */
export const closeUnstarted = internalMutation({
  args: { runId: v.id("botRuns") },
  returns: v.null(),
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get("botRuns", runId);
    if (run && !run.messageId) await finishRun(ctx, run, { status: "failed", error: "The run could not be started." });
    return null;
  },
});

/**
 * Gives an admitted run its conversation and messages, in one transaction, so
 * a message in a bot's conversation always has its run. Null when the run ended
 * before it got here. `created: false` means another start of it was first.
 */
export const openRun = mutation({
  args: { internalKey: v.string(), runId: v.id("botRuns"), runModel: runModelValidator },
  returns: v.union(
    v.null(),
    v.object({
      created: v.boolean(),
      projectId: v.id("projects"),
      conversationId: v.id("conversations"),
      messageId: v.id("messages"),
    }),
  ),
  handler: async (ctx, { internalKey, runId, runModel }) => {
    validateInternalKey(internalKey);
    const run = await ctx.db.get("botRuns", runId);
    if (!run) return null;
    const { projectId, botId, botName } = run;
    if (run.messageId && run.conversationId) {
      return { created: false, projectId, conversationId: run.conversationId, messageId: run.messageId };
    }
    if (run.status !== "running") return null;

    const conversationId = await ctx.db.insert("conversations", {
      projectId, botId, title: botName, updatedAt: Date.now(),
    });
    await ctx.db.insert("messages", { conversationId, projectId, role: "user", content: `Run "${botName}"` });
    const messageId = await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing", runModel,
    });
    await recordRunStarted(ctx, projectId);
    await ctx.db.patch("botRuns", runId, { conversationId, messageId });
    return { created: true, projectId, conversationId, messageId };
  },
});

// ─── Runs ───

async function getOwnedRun(ctx: MutationCtx, runId: string, ownerId: string) {
  const id = ctx.db.normalizeId("botRuns", runId);
  const run = id && (await ctx.db.get("botRuns", id));
  if (!run || run.ownerId !== ownerId) throw appError("NOT_FOUND", "Bot run not found");
  return run;
}

/** Every run in `run`'s chain, the first one included. */
async function chainOf(ctx: MutationCtx, run: Doc<"botRuns">) {
  const rootId = run.rootRunId ?? run._id;
  const root = await ctx.db.get("botRuns", rootId);
  const rest = await ctx.db
    .query("botRuns")
    .withIndex("by_rootRunId", (q) => q.eq("rootRunId", rootId))
    .take(MAX_RUNS_PER_CHAIN);
  return root ? [root, ...rest] : rest;
}

// Admission keeps at most MAX_PARALLEL_RUNS_PER_OWNER runs per owner and one
// per project in "running", which bounds both `.collect()` calls.
const runningOfOwner = (ctx: MutationCtx, ownerId: string) =>
  ctx.db
    .query("botRuns")
    .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", ownerId).eq("status", "running"))
    .collect();

export const runningInProject = (ctx: QueryCtx | MutationCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("botRuns")
    .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId).eq("status", "running"))
    .collect();

const stoppedRunValidator = v.object({ runId: v.id("botRuns"), messageId: v.optional(v.id("messages")) });
export const stoppedRunsValidator = v.array(stoppedRunValidator);

/**
 * Stops the runs that are still going, cancels their messages and returns them.
 * The caller then tells Inngest (`cancelStoppedRuns`); without that the run
 * still ends at its next model call.
 */
async function stopRuns(
  ctx: MutationCtx,
  runs: Doc<"botRuns">[],
  stoppedBy: typeof botRunStoppedByValidator.type = "owner",
) {
  const stopped: (typeof stoppedRunValidator.type)[] = [];
  for (const run of runs) {
    if (!(await closeRun(ctx, run, { status: "stopped", stoppedBy }))) continue;
    const message = run.messageId && (await ctx.db.get("messages", run.messageId));
    if (message?.status === "processing") await endMessage(ctx, message, "cancelled");
    stopped.push({ runId: run._id, messageId: run.messageId });
  }
  return stopped;
}

/** For a project being deleted: its rows go later, in batches. */
export const stopProjectBotRuns = async (ctx: MutationCtx, projectId: Id<"projects">) =>
  stopRuns(ctx, await runningInProject(ctx, projectId));

export const stopRunsOfBot = async (ctx: MutationCtx, bot: Doc<"bots">) =>
  stopRuns(ctx, (await runningInProject(ctx, bot.projectId)).filter((run) => run.botId === bot._id));

export const stopOwnerBotRuns = async (ctx: MutationCtx, ownerId: string) =>
  stopRuns(ctx, await runningOfOwner(ctx, ownerId));

/** Ends one run from the server; see `finishRun`. */
export const endRun = mutation({
  args: {
    internalKey: v.string(),
    runId: v.id("botRuns"),
    end: v.union(
      v.object({ status: v.literal("completed") }),
      v.object({ status: v.literal("failed"), error: v.string() }),
      v.object({ status: v.literal("stopped"), stoppedBy: botRunStoppedByValidator }),
    ),
  },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, runId, end }) => {
    validateInternalKey(internalKey);
    const run = await ctx.db.get("botRuns", runId);
    // The project may have been deleted mid-run.
    if (!run) return false;
    return await finishRun(ctx, run, end);
  },
});

/** Stops the project's bot run for a message its owner sent there. */
export const stopForUserMessage = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: stoppedRunsValidator,
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    return await stopRuns(ctx, await runningInProject(ctx, projectId), "user_message");
  },
});

// The three stops below act only on runs read in their own transaction, so a
// late click can't reach a run admitted after it. Each returns what it stopped.
// Server only, because the caller also cancels the agent runs; `ownerId` is the
// signed-in user's, never from a request body.

export const stopRun = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), runId: v.string() },
  returns: stoppedRunsValidator,
  handler: async (ctx, { internalKey, ownerId, runId }) => {
    validateInternalKey(internalKey);
    return await stopRuns(ctx, [await getOwnedRun(ctx, runId, ownerId)]);
  },
});

/** Stops every run in the chain `runId` belongs to. */
export const stopChain = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), runId: v.string() },
  returns: stoppedRunsValidator,
  handler: async (ctx, { internalKey, ownerId, runId }) => {
    validateInternalKey(internalKey);
    return await stopRuns(ctx, await chainOf(ctx, await getOwnedRun(ctx, runId, ownerId)));
  },
});

/** Stops all of the owner's bot runs, in every project. */
export const stopAll = mutation({
  args: { internalKey: v.string(), ownerId: v.string() },
  returns: stoppedRunsValidator,
  handler: async (ctx, { internalKey, ownerId }) => {
    validateInternalKey(internalKey);
    return await stopOwnerBotRuns(ctx, ownerId);
  },
});
