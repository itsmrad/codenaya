import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { assertModelChoice } from "./aiProviders";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { MAX_PROJECT_CONNECTIONS } from "./integrations";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import schema, { botFieldsValidator, botRunStoppedByValidator } from "./schema";
import { resolveProjectSkills } from "./skills";
import {
  DEDUPE_KEY_MAX_LENGTH,
  FAILURES_TO_DISABLE,
  MAX_BOT_DEPTH,
  MAX_BOTS_PER_PROJECT,
  MAX_PARALLEL_RUNS_PER_OWNER,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_RUNS_PER_CHAIN,
  RUN_ERROR_MAX_LENGTH,
  validateBot,
} from "../src/features/bots/limits";
import { BOT_REFUSALS, type BotRefusal } from "../src/features/bots/refusals";

/**
 * Bots and the bookkeeping of their runs (ADR 0017). `admitBotRun` is the only
 * way a run row is created, so every limit is enforced there. Nothing in this
 * file starts or cancels an agent run.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Off unless the deployment sets BOTS_ENABLED to "true". */
const botsEnabled = () => process.env.BOTS_ENABLED?.trim() === "true";

const botValidator = schema.tables.bots.validator.extend({
  _id: v.id("bots"),
  _creationTime: v.number(),
});

/** The owner's bot and its project; a bot whose project is being deleted counts as gone. */
async function getOwnedBot(ctx: QueryCtx | MutationCtx, botId: Id<"bots">, ownerId: string) {
  const bot = await ctx.db.get("bots", botId);
  if (!bot || bot.ownerId !== ownerId) throw appError("NOT_FOUND", "Bot not found");
  return { bot, project: await getOwnedProject(ctx, bot.projectId, ownerId) };
}

type BotFields = typeof botFieldsValidator.type;

/** `fields`, trimmed and without repeated names, or an error naming what is wrong. */
function parseFields(fields: BotFields): BotFields {
  const parsed = {
    ...fields,
    name: fields.name.trim(),
    instructions: fields.instructions.trim(),
    toolNames: [...new Set(fields.toolNames)],
    skillKeys: [...new Set(fields.skillKeys)],
    connectionIds: [...new Set(fields.connectionIds)],
  };
  const error = validateBot(parsed);
  if (error) throw appError("INVALID_ARGUMENT", error);
  return parsed;
}

/** Refuses a model, skill or connection the project's owner can't use there. */
async function assertPicks(
  ctx: MutationCtx,
  project: Doc<"projects">,
  picks: Partial<Pick<BotFields, "model" | "skillKeys" | "connectionIds">>,
) {
  if (picks.model) await assertModelChoice(ctx, picks.model, project.ownerId);
  if (picks.skillKeys?.length) {
    const known = new Set<string>((await resolveProjectSkills(ctx, project)).map((skill) => skill.key));
    if (picks.skillKeys.some((key) => !known.has(key))) {
      throw appError("INVALID_ARGUMENT", "A selected skill isn't available in this project");
    }
  }
  if (picks.connectionIds?.length) {
    const links = await ctx.db
      .query("projectConnections")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .take(MAX_PROJECT_CONNECTIONS);
    const known = new Set(links.map((link) => link._id));
    if (picks.connectionIds.some((id) => !known.has(id))) {
      throw appError("INVALID_ARGUMENT", "A selected connection isn't linked to this project");
    }
  }
}

// ─── Bots ───

/** The project's bots, oldest first. */
export const list = query({
  args: { projectId: v.id("projects") },
  returns: v.array(botValidator),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    return await ctx.db
      .query("bots")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .take(MAX_BOTS_PER_PROJECT);
  },
});

export const get = query({
  args: { botId: v.id("bots") },
  returns: botValidator,
  handler: async (ctx, { botId }) => {
    const identity = await verifyAuth(ctx);
    return (await getOwnedBot(ctx, botId, identity.subject)).bot;
  },
});

export const create = mutation({
  args: botFieldsValidator.extend({ projectId: v.id("projects") }).fields,
  returns: v.id("bots"),
  handler: async (ctx, { projectId, ...input }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    const fields = parseFields(input);
    await assertPicks(ctx, project, fields);

    const existing = await ctx.db
      .query("bots")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .take(MAX_BOTS_PER_PROJECT);
    if (existing.length === MAX_BOTS_PER_PROJECT) {
      throw appError("LIMIT_EXCEEDED", `A project can have at most ${MAX_BOTS_PER_PROJECT} bots`);
    }

    return await ctx.db.insert("bots", {
      ...fields,
      projectId,
      ownerId: project.ownerId,
      consecutiveFailures: 0,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Changes the given fields. Only the picks being changed are checked against
 * the project, so a skill or connection removed since doesn't block a rename.
 */
export const update = mutation({
  args: botFieldsValidator.partial().extend({ botId: v.id("bots") }).fields,
  returns: v.null(),
  handler: async (ctx, { botId, ...changes }) => {
    const identity = await verifyAuth(ctx);
    const { bot, project } = await getOwnedBot(ctx, botId, identity.subject);
    const { name, mark, instructions, model, toolNames, skillKeys, connectionIds, creditsPerRun, creditsPerDay, enabled } = bot;
    const fields = parseFields({
      name, mark, instructions, model, toolNames, skillKeys, connectionIds, creditsPerRun, creditsPerDay, enabled,
      ...changes,
    });
    await assertPicks(ctx, project, changes);

    await ctx.db.patch("bots", botId, {
      ...fields,
      ...(fields.enabled && !bot.enabled ? { consecutiveFailures: 0 } : {}),
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** Deletes a bot and stops its run. Its past runs stay, so a chain's limits still count them. */
export const remove = mutation({
  args: { botId: v.id("bots") },
  returns: v.null(),
  handler: async (ctx, { botId }) => {
    const identity = await verifyAuth(ctx);
    const { bot } = await getOwnedBot(ctx, botId, identity.subject);
    const running = await runningInProject(ctx, bot.projectId);
    await stopRuns(ctx, running.filter((run) => run.botId === botId));
    await ctx.db.delete("bots", botId);
    return null;
  },
});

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
 * `existing: true` means this key was admitted before; that run may be over.
 */
export const admitBotRun = mutation({
  args: {
    internalKey: v.string(),
    botId: v.id("bots"),
    ownerId: v.string(),
    dedupeKey: v.string(),
    /** The run handing work to this one. */
    parentRunId: v.optional(v.id("botRuns")),
  },
  returns: v.union(
    v.object({ admitted: v.literal(true), runId: v.id("botRuns"), existing: v.boolean() }),
    v.object({
      admitted: v.literal(false),
      reason: v.union(
        v.literal("bots_off"),
        v.literal("bot_disabled"),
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
  handler: async (ctx, { internalKey, botId, ownerId, dedupeKey, parentRunId }) => {
    validateInternalKey(internalKey);
    const { bot } = await getOwnedBot(ctx, botId, ownerId);
    if (dedupeKey.length < 1 || dedupeKey.length > DEDUPE_KEY_MAX_LENGTH) {
      throw appError("INVALID_ARGUMENT", `The dedupe key must be 1-${DEDUPE_KEY_MAX_LENGTH} characters`);
    }

    // First, so a retry gets its run back whatever has changed since.
    const existing = await ctx.db
      .query("botRuns")
      .withIndex("by_botId_and_dedupeKey", (q) => q.eq("botId", botId).eq("dedupeKey", dedupeKey))
      .unique();
    if (existing) return { admitted: true as const, runId: existing._id, existing: true };

    if (!botsEnabled()) return refuse("bots_off");
    if (!bot.enabled) return refuse("bot_disabled");

    const parent = parentRunId && (await getOwnedRun(ctx, parentRunId, ownerId));
    const depth = parent ? parent.depth + 1 : 0;
    if (parent) {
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
    return { admitted: true as const, runId, existing: false };
  },
});

// ─── Runs ───

async function getOwnedRun(ctx: MutationCtx, runId: Id<"botRuns">, ownerId: string) {
  const run = await ctx.db.get("botRuns", runId);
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

const runningInProject = (ctx: MutationCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("botRuns")
    .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId).eq("status", "running"))
    .collect();

type RunEnd =
  | { status: "completed" }
  | { status: "failed"; error: string }
  | { status: "stopped"; stoppedBy: typeof botRunStoppedByValidator.type };

/** The one place a run leaves "running". False when it had already ended: the first end wins. */
async function closeRun(ctx: MutationCtx, run: Doc<"botRuns">, end: RunEnd) {
  if (run.status !== "running") return false;
  await ctx.db.patch("botRuns", run._id, { ...end, endedAt: Date.now() });
  return true;
}

/** Stops the runs that are still going and returns their ids. */
async function stopRuns(ctx: MutationCtx, runs: Doc<"botRuns">[]) {
  const stopped: Id<"botRuns">[] = [];
  for (const run of runs) {
    if (await closeRun(ctx, run, { status: "stopped", stoppedBy: "owner" })) stopped.push(run._id);
  }
  return stopped;
}

/** For a project being deleted: its rows go later, in batches. */
export const stopProjectBotRuns = async (ctx: MutationCtx, projectId: Id<"projects">) =>
  stopRuns(ctx, await runningInProject(ctx, projectId));

export const stopOwnerBotRuns = async (ctx: MutationCtx, ownerId: string) =>
  stopRuns(ctx, await runningOfOwner(ctx, ownerId));

/**
 * Ends one run from the server. Returns whether this call ended it. Failures in
 * a row switch the bot off; a stopped run counts neither way.
 */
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
    const ended = await closeRun(
      ctx,
      run,
      end.status === "failed" ? { ...end, error: end.error.slice(0, RUN_ERROR_MAX_LENGTH) } : end,
    );
    const bot = await ctx.db.get("bots", run.botId);
    if (!ended || !bot || end.status === "stopped") return ended;

    const consecutiveFailures = end.status === "failed" ? bot.consecutiveFailures + 1 : 0;
    await ctx.db.patch("bots", bot._id, {
      consecutiveFailures,
      ...(consecutiveFailures >= FAILURES_TO_DISABLE ? { enabled: false } : {}),
    });
    return true;
  },
});

// The three stops below act only on runs read in their own transaction, so a
// late click can't reach a run admitted after it. Each returns what it stopped.

export const stopRun = mutation({
  args: { runId: v.id("botRuns") },
  returns: v.array(v.id("botRuns")),
  handler: async (ctx, { runId }) => {
    const identity = await verifyAuth(ctx);
    return await stopRuns(ctx, [await getOwnedRun(ctx, runId, identity.subject)]);
  },
});

/** Stops every run in the chain `runId` belongs to. */
export const stopChain = mutation({
  args: { runId: v.id("botRuns") },
  returns: v.array(v.id("botRuns")),
  handler: async (ctx, { runId }) => {
    const identity = await verifyAuth(ctx);
    const run = await getOwnedRun(ctx, runId, identity.subject);
    return await stopRuns(ctx, await chainOf(ctx, run));
  },
});

/** Stops all of the caller's bot runs, in every project. */
export const stopAll = mutation({
  args: {},
  returns: v.array(v.id("botRuns")),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    return await stopOwnerBotRuns(ctx, identity.subject);
  },
});
