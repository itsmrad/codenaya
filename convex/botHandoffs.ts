import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query, type QueryCtx } from "./_generated/server";
import { refuseHandoff, runOfMessage } from "./botRunEnd";
import { validateInternalKey } from "./internalKey";
import schema, { botHandoffValidator } from "./schema";
import { HANDOFF_BRIEF_MAX_LENGTH, handoffsPaused, MAX_BOT_DEPTH, RUN_START_TIMEOUT_MS } from "../src/features/bots/limits";
import { HANDOFF_ENDS } from "../src/features/bots/refusals";

/**
 * A bot handing work to another (ADR 0017). A run only records what it asks
 * for. Once it has completed, the app starts the next bot with `startBotRun`,
 * and `admitBotRun` checks everything again and marks the hand-off as started.
 */

/** The bots `run` may hand work to now: its owner's picks that are still there, on and not paused. None from a run that only reads or the last depth. */
export async function handoffTargets(ctx: QueryCtx, run: Doc<"botRuns">, bot: Doc<"bots">) {
  // The stages of a pipeline are fixed.
  if (run.pipelineRunId || run.trial || run.suggests || run.depth >= MAX_BOT_DEPTH) return [];
  const targets = await Promise.all((bot.handoffBotIds ?? []).map((id) => ctx.db.get("bots", id)));
  return targets.flatMap((target) => (target?.enabled && !handoffsPaused(target) ? [target] : []));
}

/** Records what the run behind `messageId` hands on. Returns what to tell the model when it can't, or null. */
export const request = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), botId: v.string(), brief: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { internalKey, messageId, botId, ...args }) => {
    validateInternalKey(internalKey);
    const run = await runOfMessage(ctx, messageId);
    const bot = run && (await ctx.db.get("bots", run.botId));
    if (!bot || run.status !== "running") return "This run was stopped.";
    const brief = args.brief.trim();
    if (run.handoff) {
      // A step that is repeated because its answer was lost.
      if (run.handoff.botId === botId && run.handoff.brief === brief) return null;
      return `This run has already handed work to "${run.handoff.botName}", and it can do that only once.`;
    }
    const target = (await handoffTargets(ctx, run, bot)).find(({ _id }) => _id === botId);
    if (!target) return "This isn't one of the bots you can hand work to. Use a botId from the tool's description.";
    if (brief.length < 1 || brief.length > HANDOFF_BRIEF_MAX_LENGTH) {
      return `The brief must be 1-${HANDOFF_BRIEF_MAX_LENGTH.toLocaleString("en-US")} characters.`;
    }
    await ctx.db.patch("botRuns", run._id, {
      handoff: { botId: target._id, botName: target.name, brief, status: "waiting" },
    });
    return null;
  },
});

/** What the completed run behind `messageId` hands on, or null when there is nothing to start. */
export const toStart = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.union(
    v.null(),
    schema.tables.botRuns.validator.pick("ownerId", "botName")
      .extend({ ...botHandoffValidator.pick("botId", "brief").fields, parentRunId: v.id("botRuns") }),
  ),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const run = await runOfMessage(ctx, messageId);
    // One that is "started" too: its start may have died before the run was sent, and a retry goes on with it.
    if (run?.status !== "completed" || !run.handoff || run.handoff.status === "refused") return null;
    const { botId, brief } = run.handoff;
    return { parentRunId: run._id, ownerId: run.ownerId, botName: run.botName, botId, brief };
  },
});

/** Records why the hand-off of the run behind `messageId` started nothing. */
export const refuse = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, { internalKey, messageId, reason }) => {
    validateInternalKey(internalKey);
    const run = await runOfMessage(ctx, messageId);
    if (run) await refuseHandoff(ctx, run, reason);
    return null;
  },
});

/** Gives up on a hand-off that still waits `RUN_START_TIMEOUT_MS` after its run completed. */
export const expire = internalMutation({
  args: { runId: v.id("botRuns") },
  returns: v.null(),
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get("botRuns", runId);
    // Approved again since: that approval has its own time.
    if (run?.handoff?.approvedAt !== undefined && Date.now() - run.handoff.approvedAt < RUN_START_TIMEOUT_MS) return null;
    if (run) await refuseHandoff(ctx, run, HANDOFF_ENDS.unstarted);
    return null;
  },
});
