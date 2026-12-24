import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { refuseHandoff } from "./botRunEnd";
import { botsEnabled, stageToStart } from "./botRuns";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import { pipelineStageValidator } from "./schema";
import {
  DEDUPE_KEY_MAX_LENGTH, HANDOFF_BRIEF_MAX_LENGTH, MAX_PIPELINES_PER_PROJECT, MAX_RUNS_PER_PIPELINE, PIPELINE_NOTE_MAX_LENGTH, PIPELINE_RUNS_KEPT,
  RUN_START_TIMEOUT_MS, validatePipeline,
} from "../src/features/bots/limits";
import { BOT_REFUSALS, HANDOFF_ENDS } from "../src/features/bots/refusals";
import { detectCredential } from "../src/features/integrations/credential-guard";

/**
 * Bots that work one after the other. After each one their owner approves the
 * next, sends the work back or ends it (ADR 0017). Such a decision is a hand-off
 * a person makes: it goes on the completed run, and `startBotRun` starts the bot with every limit.
 * Nothing here starts by itself or sleeps, so a restart loses nothing.
 */

const stateValidator = v.union(
  v.literal("starting"), v.literal("running"), v.literal("waiting"),
  v.literal("completed"), v.literal("failed"), v.literal("stopped"), v.literal("ended"),
);

const runViewValidator = v.object({
  _id: v.id("botPipelineRuns"),
  state: stateValidator,
  /** Why it failed, or why the last approval started nothing. */
  reason: v.optional(v.string()),
  /** Whether the stage that waits may be done again: enough runs are left for it and the rest. */
  canSendBack: v.boolean(),
  /** In order; those that started have their newest run. */
  stages: v.array(v.object({
    botId: v.id("bots"), name: v.string(), runId: v.optional(v.id("botRuns")), conversationId: v.optional(v.id("conversations")),
  })),
});

async function getOwnedPipeline(ctx: QueryCtx | MutationCtx, pipelineId: string, ownerId: string) {
  const id = ctx.db.normalizeId("botPipelines", pipelineId);
  const pipeline = id && (await ctx.db.get("botPipelines", id));
  if (!pipeline || pipeline.ownerId !== ownerId) throw appError("NOT_FOUND", "Pipeline not found");
  await getOwnedProject(ctx, pipeline.projectId, ownerId);
  return pipeline;
}

async function getOwnedPipelineRun(ctx: QueryCtx | MutationCtx, pipelineRunId: string, ownerId: string) {
  const id = ctx.db.normalizeId("botPipelineRuns", pipelineRunId);
  const run = id && (await ctx.db.get("botPipelineRuns", id));
  if (!run || run.ownerId !== ownerId) throw appError("NOT_FOUND", "Pipeline run not found");
  await getOwnedProject(ctx, run.projectId, ownerId);
  return run;
}

/** Newest first, at most the PIPELINE_RUNS_KEPT that `begin` leaves. */
const runsOf = (ctx: QueryCtx | MutationCtx, pipelineId: Id<"botPipelines">) =>
  ctx.db.query("botPipelineRuns").withIndex("by_pipelineId", (q) => q.eq("pipelineId", pipelineId)).order("desc");

/** Where a pipeline run stands, from the run of its last stage. */
async function stateOf(ctx: QueryCtx | MutationCtx, run: Doc<"botPipelineRuns">): Promise<{
  state: typeof stateValidator.type; reason?: string; last?: Doc<"botRuns">;
}> {
  const newest = run.runs.at(-1);
  const last = (newest && (await ctx.db.get("botRuns", newest.runId))) || undefined;
  if (last?.status === "running") return { state: "running", last };
  if (run.endedAt !== undefined) return { state: "ended", last };
  if (!last) return { state: "starting" };
  if (last.status !== "completed") return { state: last.status, reason: last.error, last };
  if (newest?.stage === run.stages.length - 1) return { state: "completed", last };
  if (last.handoff?.status === "waiting") return { state: "starting", last };
  return { state: "waiting", reason: last.handoff?.reason, last };
}

const isOver = (state: typeof stateValidator.type) => state === "completed" || state === "failed" || state === "stopped" || state === "ended";

/** The stage of the newest run may be done again and every one after it once. */
const canSendBack = ({ runs, stages }: Doc<"botPipelineRuns">) =>
  runs.length + stages.length - (runs.at(-1)?.stage ?? 0) <= MAX_RUNS_PER_PIPELINE;

/** `fields`, trimmed, or an error naming what is wrong. The stages must be bots of the project. */
async function parse(ctx: MutationCtx, projectId: Id<"projects">, fields: Pick<Doc<"botPipelines">, "name" | "stages">) {
  const parsed = {
    name: fields.name.trim(),
    stages: fields.stages.map(({ botId, instruction }) => ({ botId, instruction: instruction.trim() })),
  };
  const error = validatePipeline(parsed);
  if (error) throw appError("INVALID_ARGUMENT", error);
  for (const { botId } of parsed.stages) {
    if ((await ctx.db.get("bots", botId))?.projectId !== projectId) {
      throw appError("INVALID_ARGUMENT", "The stages must be bots in this project");
    }
  }
  return parsed;
}

const ofProject = (ctx: QueryCtx | MutationCtx, projectId: Id<"projects">) =>
  ctx.db.query("botPipelines").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).take(MAX_PIPELINES_PER_PROJECT);

/** The project's pipelines, oldest first, each with its newest run. */
export const list = query({
  args: { projectId: v.id("projects") },
  returns: v.array(v.object({
    _id: v.id("botPipelines"),
    name: v.string(),
    enabled: v.boolean(),
    /** `name` is null for a bot that was deleted. */
    stages: v.array(pipelineStageValidator.extend({ name: v.union(v.string(), v.null()) })),
    run: v.union(v.null(), runViewValidator),
  })),
  handler: async (ctx, { projectId }) => {
    const { subject } = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, subject);
    return await Promise.all((await ofProject(ctx, projectId)).map(async ({ _id, name, enabled, stages }) => {
      const run = await runsOf(ctx, _id).first();
      const at = run && (await stateOf(ctx, run));
      return {
        _id, name, enabled,
        stages: await Promise.all(stages.map(async (stage) => ({ ...stage, name: (await ctx.db.get("bots", stage.botId))?.name ?? null }))),
        run: run && at ? {
          _id: run._id, state: at.state, reason: at.reason, canSendBack: canSendBack(run),
          stages: await Promise.all(run.stages.map(async ({ botId, name }, i) => {
            const runId = run.runs.findLast(({ stage }) => stage === i)?.runId;
            return { botId, name, runId, conversationId: (runId && (await ctx.db.get("botRuns", runId))?.conversationId) || undefined };
          })),
        } : null,
      };
    }));
  },
});

/** A new pipeline is switched off. */
export const create = mutation({
  args: { projectId: v.id("projects"), name: v.string(), stages: v.array(pipelineStageValidator) },
  returns: v.id("botPipelines"),
  handler: async (ctx, { projectId, ...fields }) => {
    const { subject: ownerId } = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, ownerId);
    const parsed = await parse(ctx, projectId, fields);
    if ((await ofProject(ctx, projectId)).length >= MAX_PIPELINES_PER_PROJECT) {
      throw appError("LIMIT_EXCEEDED", `A project can have at most ${MAX_PIPELINES_PER_PROJECT} pipelines`);
    }
    return await ctx.db.insert("botPipelines", { projectId, ownerId, ...parsed, enabled: false, updatedAt: Date.now() });
  },
});

/** A run that is going keeps the stages it started with. */
export const update = mutation({
  args: {
    pipelineId: v.id("botPipelines"),
    name: v.optional(v.string()), stages: v.optional(v.array(pipelineStageValidator)), enabled: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { pipelineId, name, stages, enabled }) => {
    const { subject } = await verifyAuth(ctx);
    const pipeline = await getOwnedPipeline(ctx, pipelineId, subject);
    // Switching it on or off goes without a look at the stages: one may be deleted since.
    const parsed = name === undefined && stages === undefined
      ? {}
      : await parse(ctx, pipeline.projectId, { name: name ?? pipeline.name, stages: stages ?? pipeline.stages });
    await ctx.db.patch("botPipelines", pipelineId, { ...parsed, ...(enabled === undefined ? {} : { enabled }), updatedAt: Date.now() });
    return null;
  },
});

/** A stage that is running finishes; no other follows. */
export const remove = mutation({
  args: { pipelineId: v.id("botPipelines") },
  returns: v.null(),
  handler: async (ctx, { pipelineId }) => {
    const { subject } = await verifyAuth(ctx);
    await getOwnedPipeline(ctx, pipelineId, subject);
    for (const run of await runsOf(ctx, pipelineId).take(PIPELINE_RUNS_KEPT)) {
      const { last } = await stateOf(ctx, run);
      if (last) await refuseHandoff(ctx, last, HANDOFF_ENDS.stopped);
      await ctx.db.delete("botPipelineRuns", run._id);
    }
    await ctx.db.delete("botPipelines", pipelineId);
    return null;
  },
});

/** The owner ends a run instead of approving its next stage. A stage that is running is stopped like any bot run, not here. */
export const end = mutation({
  args: { pipelineRunId: v.id("botPipelineRuns") },
  returns: v.null(),
  handler: async (ctx, { pipelineRunId }) => {
    const { subject } = await verifyAuth(ctx);
    const run = await getOwnedPipelineRun(ctx, pipelineRunId, subject);
    const { state, last } = await stateOf(ctx, run);
    if (state === "running") throw appError("CONFLICT", "A stage is still running. Stop it first.");
    if (isOver(state)) return null;
    if (last) await refuseHandoff(ctx, last, HANDOFF_ENDS.stopped);
    await ctx.db.patch("botPipelineRuns", pipelineRunId, { endedAt: Date.now() });
    return null;
  },
});

// Server only, because the caller also starts the bot; `ownerId` is the
// signed-in user's, never from a request body.

/** Opens a run of the pipeline; the caller starts its first bot. The same `requestId` gets the same run. */
export const begin = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), pipelineId: v.string(), requestId: v.string() },
  returns: v.union(
    v.object({ pipelineRunId: v.id("botPipelineRuns"), botId: v.id("bots") }),
    v.object({ refused: v.string() }),
  ),
  handler: async (ctx, { internalKey, ownerId, pipelineId, requestId }) => {
    validateInternalKey(internalKey);
    if (requestId.length < 1 || requestId.length > DEDUPE_KEY_MAX_LENGTH) throw appError("INVALID_ARGUMENT", "Invalid request id");
    const pipeline = await getOwnedPipeline(ctx, pipelineId, ownerId);
    const runs = await runsOf(ctx, pipeline._id).take(PIPELINE_RUNS_KEPT);
    const same = runs.find((run) => run.requestId === requestId);
    if (same) return { pipelineRunId: same._id, botId: same.stages[0].botId };

    if (!botsEnabled()) return { refused: BOT_REFUSALS.bots_off };
    if (!pipeline.enabled) return { refused: "This pipeline is switched off." };
    // One at a time in a project: they change the same files, and one that waits still counts on them.
    for (const other of await ofProject(ctx, pipeline.projectId)) {
      const newest = await runsOf(ctx, other._id).first();
      if (!newest) continue;
      const { state, last } = await stateOf(ctx, newest);
      // One whose first bot never got a run is not in the way for longer than a start may take.
      const lost = !last && Date.now() - newest._creationTime >= RUN_START_TIMEOUT_MS;
      if (!isOver(state) && !lost) return { refused: `The pipeline "${other.name}" is still going. Finish or end it first.` };
    }
    const stages = [];
    for (const stage of pipeline.stages) {
      const bot = await ctx.db.get("bots", stage.botId);
      if (!bot) return { refused: "A bot of this pipeline was deleted. Pick another one for that stage." };
      stages.push({ ...stage, name: bot.name });
    }
    if (runs.length === PIPELINE_RUNS_KEPT) await ctx.db.delete("botPipelineRuns", runs[PIPELINE_RUNS_KEPT - 1]._id);
    const pipelineRunId = await ctx.db.insert("botPipelineRuns", {
      pipelineId: pipeline._id, projectId: pipeline.projectId, ownerId, stages, runs: [], requestId,
    });
    return { pipelineRunId, botId: stages[0].botId };
  },
});

/** Forgets a run whose first bot could not start: nothing happened. */
export const discard = mutation({
  args: { internalKey: v.string(), pipelineRunId: v.id("botPipelineRuns") },
  returns: v.null(),
  handler: async (ctx, { internalKey, pipelineRunId }) => {
    validateInternalKey(internalKey);
    const run = await ctx.db.get("botPipelineRuns", pipelineRunId);
    if (run?.runs.length === 0) await ctx.db.delete("botPipelineRuns", pipelineRunId);
    return null;
  },
});

/**
 * The owner's decision about the stage that waits: hands its work to the next
 * bot, or with `sendBack` to the same one again, which needs a note. Returns that stage's message, from which the caller starts the hand-off
 * (`runHandoff`), or null when nothing waits for a decision, as on a second click.
 */
export const decide = mutation({
  args: {
    internalKey: v.string(), ownerId: v.string(), pipelineRunId: v.string(),
    /** The stage the owner looked at, so a late click can't approve the one after it. */
    runId: v.string(),
    note: v.optional(v.string()),
    sendBack: v.optional(v.literal(true)),
  },
  returns: v.union(v.null(), v.object({ messageId: v.id("messages") })),
  handler: async (ctx, { internalKey, ownerId, runId, sendBack, ...args }) => {
    validateInternalKey(internalKey);
    const run = await getOwnedPipelineRun(ctx, args.pipelineRunId, ownerId);
    const { state, last } = await stateOf(ctx, run);
    if (state !== "waiting" || !last?.messageId || last._id !== runId) return null;
    const note = args.note?.trim();
    if (note && note.length > PIPELINE_NOTE_MAX_LENGTH) {
      throw appError("INVALID_ARGUMENT", `The note can have at most ${PIPELINE_NOTE_MAX_LENGTH} characters`);
    }
    if (note && detectCredential(note).detected) throw appError("INVALID_ARGUMENT", "The note can't hold passwords or keys. Remove the secret");
    if (sendBack && !note) throw appError("INVALID_ARGUMENT", "Say in the note what should change");
    if (sendBack && !canSendBack(run)) {
      throw appError("LIMIT_EXCEEDED", "This was sent back too often. Approve it, or end it and start again");
    }
    const next = run.stages[stageToStart(run, { sentBack: sendBack })];
    const reply = (await ctx.db.get("messages", last.messageId))?.content.trim() || "It left no reply.";
    await ctx.db.patch("botRuns", last._id, {
      handoff: {
        botId: next.botId, botName: next.name, status: "waiting", approvedAt: Date.now(),
        ...(note ? { note } : {}), ...(sendBack ? { sentBack: sendBack } : {}),
        brief: `Its reply:\n${reply}`.slice(0, HANDOFF_BRIEF_MAX_LENGTH).toWellFormed(),
      },
    });
    // A start that is lost leaves the stage to be decided again.
    await ctx.scheduler.runAfter(RUN_START_TIMEOUT_MS, internal.botHandoffs.expire, { runId: last._id });
    return { messageId: last.messageId };
  },
});
