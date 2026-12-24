import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordRunStarted } from "./activationEvents";
import { closeRun, finishRun, refuseHandoff, runOfMessage, stoppedRunValidator, stoppedRunsValidator } from "./botRunEnd";
import { getOwnedBot } from "./bots";
import { MAX_CHECKPOINT_FILES } from "./checkpoints";
import { creditsOfRun } from "./credits";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";

import { endRun as endMessage } from "./runEndings";
import schema, { botFieldsValidator, botRunStoppedByValidator, botRunTriggerValidator, runModelValidator } from "./schema";
import { goingOn } from "./waitingMessages";
import {
  DEDUPE_KEY_MAX_LENGTH,
  handoffsPaused,
  MAX_BOT_DEPTH,
  MAX_PARALLEL_RUNS_PER_OWNER,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_RUNS_PER_CHAIN,
  MAX_RUNS_PER_PIPELINE,
  RUN_START_TIMEOUT_MS,
} from "../src/features/bots/limits";
import { BOT_REFUSALS, HANDOFF_ENDS, type BotRefusal } from "../src/features/bots/refusals";
import { isImporting } from "../src/features/projects/utils/import-going";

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

/** A run's conversation and message, and the model the message was given: what a start sends to the agent. */
const openedRunValidator = v.object({
  projectId: v.id("projects"),
  conversationId: v.id("conversations"),
  messageId: v.id("messages"),
  runModel: runModelValidator,
});

async function openedRun(ctx: MutationCtx, { messageId }: Doc<"botRuns">) {
  const message = messageId && (await ctx.db.get("messages", messageId));
  if (!message?.runModel) return undefined;
  const { _id, projectId, conversationId, runModel } = message;
  return { messageId: _id, projectId, conversationId, runModel };
}

const runOfKey = (ctx: QueryCtx | MutationCtx, botId: Id<"bots">, dedupeKey: string) =>
  ctx.db
    .query("botRuns")
    .withIndex("by_botId_and_dedupeKey", (q) => q.eq("botId", botId).eq("dedupeKey", dedupeKey))
    .unique();

/** The model and limit to check before a start writes anything; null when the start has a run already. */
export const modelForStart = query({
  args: { internalKey: v.string(), botId: v.string(), ownerId: v.string(), dedupeKey: v.string() },
  returns: v.union(v.null(), botFieldsValidator.fields.model.extend(botFieldsValidator.pick("creditsPerRun").fields)),
  handler: async (ctx, { internalKey, botId, ownerId, dedupeKey }) => {
    validateInternalKey(internalKey);
    const { bot } = await getOwnedBot(ctx, botId, ownerId);
    return (await runOfKey(ctx, bot._id, dedupeKey)) ? null : { ...bot.model, creditsPerRun: bot.creditsPerRun };
  },
});

/**
 * Decides whether a bot may run now and, if so, records the run. One mutation,
 * so of two starts at the same moment the second sees the first one's row.
 *
 * The caller names the owner it acts for: the signed-in user for a manual
 * start, the bot row's `ownerId` otherwise, never an id from an event payload.
 * `existing: true` means this key was admitted before; that run may be over, or
 * still without a message (no `opened`) because its first start didn't get that far.
 */
export const admitBotRun = mutation({
  args: {
    internalKey: v.string(),
    botId: v.string(),
    ownerId: v.string(),
    dedupeKey: v.string(),
    /** Unset from an app older than schedules: by hand. */
    trigger: v.optional(botRunTriggerValidator),
    /** The run handing work to this one; it must have asked for this bot. */
    parentRunId: v.optional(v.id("botRuns")),
    /** Only by hand: the bot reads and changes nothing. */
    trial: v.optional(v.literal(true)),
    /** Only for the first stage of a pipeline; the next ones have it from the run before them. */
    pipelineRunId: v.optional(v.id("botPipelineRuns")),
  },
  returns: v.union(
    schema.tables.botRuns.validator.pick("status", "stoppedBy", "error", "reservedCredits").extend({
      admitted: v.literal(true),
      runId: v.id("botRuns"),
      existing: v.boolean(),
      opened: v.optional(openedRunValidator),
      /** The bot's pick, not yet checked. */
      model: botFieldsValidator.fields.model,
    }),
    v.object({
      admitted: v.literal(false),
      reason: v.union(
        v.literal("bots_off"),
        v.literal("bot_disabled"),
        v.literal("project_archived"),
        v.literal("project_importing"),
        v.literal("schedule_off"),
        v.literal("nothing_changed"),
        v.literal("handoff_not_allowed"),
        v.literal("handoff_paused"),
        v.literal("newer_message"),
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
  handler: async (ctx, { internalKey, ownerId, dedupeKey, trigger, parentRunId, trial, ...args }) => {
    validateInternalKey(internalKey);
    const { bot, project } = await getOwnedBot(ctx, args.botId, ownerId);
    const botId = bot._id;
    if (dedupeKey.length < 1 || dedupeKey.length > DEDUPE_KEY_MAX_LENGTH) {
      throw appError("INVALID_ARGUMENT", `The dedupe key must be 1-${DEDUPE_KEY_MAX_LENGTH} characters`);
    }

    // First, so a retry gets its run back whatever has changed since.
    const existing = await runOfKey(ctx, botId, dedupeKey);
    if (existing) {
      const { _id: runId, status, stoppedBy, error, reservedCredits } = existing;
      const opened = await openedRun(ctx, existing);
      return { admitted: true as const, runId, existing: true, status, stoppedBy, error, reservedCredits, opened, model: bot.model };
    }

    if (!botsEnabled()) return refuse("bots_off");
    if (!bot.enabled) return refuse("bot_disabled");
    if (project.archivedAt !== undefined) return refuse("project_archived");
    // An import starts by deleting every file, so a run beside it would lose its work.
    if (isImporting(project)) return refuse("project_importing");
    // It may have been switched off since the tick claimed this due time.
    if (trigger === "schedule" && bot.schedule?.nextRunAt === undefined) return refuse("schedule_off");

    const parent = parentRunId && (await getOwnedRun(ctx, parentRunId, ownerId));
    // The owner's decision in a pipeline stands above what the bot may do by itself.
    const approved = parent?.handoff?.approvedAt !== undefined;
    // Depth counts the bots that start each other; here a person did.
    const depth = parent && !approved ? parent.depth + 1 : 0;
    if (parent) {
      if (parent.projectId !== bot.projectId) return refuse("other_project");
      const chain = await chainOf(ctx, parent);
      if (chain.some((run) => run.status === "stopped")) return refuse("chain_stopped");
      if (depth > MAX_BOT_DEPTH) return refuse("depth_limit");
      if (chain.length >= (approved ? MAX_RUNS_PER_PIPELINE : MAX_RUNS_PER_CHAIN)) return refuse("chain_limit");
      // A stop or the timeout may have ended the hand-off, and its owner may have withdrawn the
      // permission. A parent that is still running is refused below: it keeps the project busy.
      const from = await ctx.db.get("bots", parent.botId);
      const allowed = approved || from?.handoffBotIds?.includes(botId);
      if (parent.handoff?.status !== "waiting" || parent.handoff.botId !== botId || !allowed) {
        return refuse("handoff_not_allowed");
      }
      // That pause is for bots nobody watches.
      if (!approved && handoffsPaused(bot)) return refuse("handoff_paused");
    }
    const pipelineRunId = parent ? parent.pipelineRunId : args.pipelineRunId;
    const pipelineRun = pipelineRunId && (await ctx.db.get("botPipelineRuns", pipelineRunId));
    const stage = pipelineRun ? stageToStart(pipelineRun, parent?.handoff) : 0;
    const task = pipelineRun?.stages[stage];
    // Ended or deleted meanwhile, or not the stage that is due.
    if (pipelineRunId && (
      pipelineRun?.ownerId !== ownerId || pipelineRun.endedAt !== undefined || task?.botId !== botId
    )) return refuse("chain_stopped");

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
    // The user's message comes first, also when it waited for the run that just ended.
    if (await goingOn(ctx, bot.projectId).first()) return refuse(parent ? "newer_message" : "project_busy");
    if (parent && (await userWroteSince(ctx, parent.projectId, parent.handoff?.approvedAt ?? parent._creationTime))) return refuse("newer_message");

    // The check before a scheduled run: no model, so a skip costs nothing.
    const files = bot.schedule?.onlyIfChanged ? await filesState(ctx, bot.projectId) : undefined;
    const suggests = trigger === "schedule" && bot.schedule?.suggestOnly === true;
    if (trigger === "schedule" && files !== undefined && (await sawFiles(ctx, bot, files, suggests))) return refuse("nothing_changed");

    // Only runs that started count. Nothing is missed: this bot has no run in
    // progress (checked above), and one that ended can't start any more.
    const now = Date.now();
    const today = await ctx.db
      .query("botRuns")
      .withIndex("by_botId_and_startedAt", (q) => q.eq("botId", botId).gte("startedAt", now - (now % DAY_MS)))
      .take(MAX_RUNS_PER_BOT_PER_DAY);
    if (today.length === MAX_RUNS_PER_BOT_PER_DAY) return refuse("daily_runs");
    // Read now, because usage can arrive after a run ended. A run can pass its own limit by its last calls.
    let counted = 0;
    for (const run of today) {
      const charged = run.messageId ? await creditsOfRun(ctx, run.messageId, ownerId) : null;
      counted += Math.max(run.reservedCredits, charged ?? 0);
    }
    if (counted + bot.creditsPerRun > bot.creditsPerDay) return refuse("daily_credits");

    const runId = await ctx.db.insert("botRuns", {
      botId,
      botName: bot.name,
      projectId: bot.projectId,
      ownerId,
      dedupeKey,
      trigger: trigger ?? "manual",
      ...(parent ? { parentRunId: parent._id, rootRunId: parent.rootRunId ?? parent._id } : {}),
      depth,
      status: "running",
      reservedCredits: bot.creditsPerRun,
      ...(trial ? { trial } : {}),
      ...(suggests ? { suggests } : {}),
      ...(files !== undefined ? { filesState: files } : {}),
      ...(pipelineRunId && task ? {
        pipelineRunId,
        stageTask: { instruction: task.instruction, note: parent?.handoff?.note, sentBack: parent?.handoff?.sentBack },
      } : {}),
    });
    if (pipelineRun) await ctx.db.patch("botPipelineRuns", pipelineRun._id, { runs: [...pipelineRun.runs, { stage, runId }] });
    if (parent?.handoff) await ctx.db.patch("botRuns", parent._id, { handoff: { ...parent.handoff, status: "started", runId } });
    // A starter that dies before the run has a message would block the project for good.
    await ctx.scheduler.runAfter(RUN_START_TIMEOUT_MS, internal.botRuns.closeUnstarted, { runId });
    return {
      admitted: true as const, runId, existing: false, status: "running" as const,
      reservedCredits: bot.creditsPerRun, model: bot.model,
    };
  },
});

/**
 * Tells two states of a project's files apart: every change writes `updatedAt`,
 * except a deletion, which changes the count. Undefined for a project too big to look through.
 */
async function filesState(ctx: MutationCtx, projectId: Id<"projects">) {
  const files = await ctx.db
    .query("files")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .take(MAX_CHECKPOINT_FILES + 1);
  if (files.length > MAX_CHECKPOINT_FILES) return undefined;
  return `${files.length}:${files.reduce((latest, { updatedAt }) => Math.max(latest, updatedAt), 0)}`;
}

/**
 * Whether the bot's last run of this kind completed on these files, with the bot as it is now.
 * Files are compared with how that run found them, so nothing changed meanwhile
 * is missed; a run that changed some itself is followed by one more.
 */
async function sawFiles(ctx: MutationCtx, bot: Doc<"bots">, files: string, suggests: boolean) {
  const runs = await ctx.db
    .query("botRuns")
    .withIndex("by_botId_and_startedAt", (q) => q.eq("botId", bot._id).gt("startedAt", 0))
    .order("desc")
    // Past a few trials.
    .take(5);
  const last = runs.find((run) => !run.trial && (run.suggests ?? false) === suggests);
  return last?.status === "completed" && last.filesState === files && last._creationTime >= bot.updatedAt;
}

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
 * a message in a bot's conversation always has its run. Returns the first
 * start's when another start of it was first, and null when the run is over.
 */
export const openRun = mutation({
  args: { internalKey: v.string(), runId: v.id("botRuns"), runModel: runModelValidator },
  returns: v.union(v.null(), openedRunValidator),
  handler: async (ctx, { internalKey, runId, runModel }) => {
    validateInternalKey(internalKey);
    const run = await ctx.db.get("botRuns", runId);
    if (run?.status !== "running") return null;
    if (run.messageId) return (await openedRun(ctx, run)) ?? null;
    const { projectId, botId, botName } = run;

    const conversationId = await ctx.db.insert("conversations", {
      projectId, botId, title: botName, updatedAt: Date.now(),
    });
    await ctx.db.insert("messages", { conversationId, projectId, role: "user", content: `${run.trial ? "Try" : "Run"} "${botName}"` });
    const messageId = await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing", runModel,
    });
    await recordRunStarted(ctx, projectId, { byBot: true });
    await ctx.db.patch("botRuns", runId, { conversationId, messageId });
    return { projectId, conversationId, messageId, runModel };
  },
});

/**
 * Asked before every model call of a bot's run: whether the run behind
 * `messageId` is still going. The first yes is what starts the run (`startedAt`).
 */
export const admitModelCall = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const run = await runOfMessage(ctx, messageId);
    if (run?.status !== "running") return false;
    if (run.startedAt === undefined) await ctx.db.patch("botRuns", run._id, { startedAt: Date.now() });
    return true;
  },
});

/**
 * Fails a run that couldn't be sent to the agent, and its message with `reply`.
 * False when an earlier send did arrive and the run has started: nothing changes.
 * Otherwise it can't start any more, even if the agent gets the event after all.
 */
export const failUnsentRun = mutation({
  args: { internalKey: v.string(), runId: v.id("botRuns"), error: v.string(), reply: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, runId, error, reply }) => {
    validateInternalKey(internalKey);
    const run = await ctx.db.get("botRuns", runId);
    if (run?.startedAt !== undefined) return false;
    if (run?.status !== "running") return true;
    // The run first, so it records this reason and not its message's general one.
    await finishRun(ctx, run, { status: "failed", error });
    const message = run.messageId && (await ctx.db.get("messages", run.messageId));
    if (message?.status === "processing") await endMessage(ctx, message, "error", { content: reply, ending: "error" });
    return true;
  },
});

// ─── Runs ───

async function getOwnedRun(ctx: MutationCtx, runId: string, ownerId: string) {
  const id = ctx.db.normalizeId("botRuns", runId);
  const run = id && (await ctx.db.get("botRuns", id));
  if (!run || run.ownerId !== ownerId) throw appError("NOT_FOUND", "Bot run not found");
  return run;
}

/**
 * Whether the user has sent a chat message in the project since a hand-off's
 * run was admitted, or since the owner approved it. A hand-off waits minutes at most, and until a chat message turns up
 * only bot runs have added rows, one at a time, so this reads few.
 */
async function userWroteSince(ctx: MutationCtx, projectId: Id<"projects">, since: number) {
  // A user's message has no status, and neither has a bot run's request.
  const requests = ctx.db
    .query("messages")
    .withIndex("by_project_status", (q) =>
      q.eq("projectId", projectId).eq("status", undefined).gt("_creationTime", since));
  for await (const { conversationId } of requests) {
    if (!(await ctx.db.get("conversations", conversationId))?.botId) return true;
  }
  return false;
}

/** The stage that is due after `handoff`, the owner's decision about the last one: the next, or the same again. */
export function stageToStart({ runs }: Doc<"botPipelineRuns">, handoff?: { sentBack?: true }) {
  const last = runs.at(-1);
  return last ? last.stage + (handoff?.sentBack ? 0 : 1) : 0;
}

/** Every run in `run`'s chain, the first one included. */
async function chainOf(ctx: MutationCtx, run: Doc<"botRuns">) {
  const rootId = run.rootRunId ?? run._id;
  const root = await ctx.db.get("botRuns", rootId);
  const rest = await ctx.db
    .query("botRuns")
    .withIndex("by_rootRunId", (q) => q.eq("rootRunId", rootId))
    .take(Math.max(MAX_RUNS_PER_CHAIN, MAX_RUNS_PER_PIPELINE));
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

/**
 * Stops the runs that are still going, cancels their messages and returns them.
 * A run that is over but whose hand-off still waits starts no other.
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
    if (run.status !== "running") await refuseHandoff(ctx, run, HANDOFF_ENDS.stopped);
    if (!(await closeRun(ctx, run, { status: "stopped", stoppedBy }))) continue;
    const message = run.messageId && (await ctx.db.get("messages", run.messageId));
    if (message?.status === "processing") await endMessage(ctx, message, "cancelled");
    stopped.push({ runId: run._id, messageId: run.messageId, projectId: run.projectId });
  }
  return stopped;
}

/** For a project being deleted: its rows go later, in batches. */
export const stopProjectBotRuns = async (ctx: MutationCtx, projectId: Id<"projects">) =>
  stopRuns(ctx, await runningInProject(ctx, projectId));

export const stopRunsOfBot = async (ctx: MutationCtx, bot: Doc<"bots">) =>
  stopRuns(ctx, (await runningInProject(ctx, bot.projectId)).filter((run) => run.botId === bot._id));

export async function stopOwnerBotRuns(ctx: MutationCtx, ownerId: string) {
  // Few: a hand-off waits while its run goes on and at most RUN_START_TIMEOUT_MS after it.
  const waiting = await ctx.db
    .query("botRuns")
    .withIndex("by_ownerId_and_handoff_status", (q) => q.eq("ownerId", ownerId).eq("handoff.status", "waiting"))
    .collect();
  return await stopRuns(ctx, [...(await runningOfOwner(ctx, ownerId)), ...waiting.filter((run) => run.status !== "running")]);
}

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

/** Only for an app from before messages waited for bots, during its deploy. Remove it a release later. */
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

/** Stops every run in the chain `runId` belongs to, and a hand-off waiting between two of them. */
export const stopChain = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), runId: v.string() },
  returns: stoppedRunsValidator,
  handler: async (ctx, { internalKey, ownerId, runId }) => {
    validateInternalKey(internalKey);
    return await stopRuns(ctx, await chainOf(ctx, await getOwnedRun(ctx, runId, ownerId)));
  },
});

/** Stops all of the owner's bot runs and waiting hand-offs, in every project. */
export const stopAll = mutation({
  args: { internalKey: v.string(), ownerId: v.string() },
  returns: stoppedRunsValidator,
  handler: async (ctx, { internalKey, ownerId }) => {
    validateInternalKey(internalKey);
    return await stopOwnerBotRuns(ctx, ownerId);
  },
});
