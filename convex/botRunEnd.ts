import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { botRunStoppedByValidator } from "./schema";
import { queueGoesOn } from "./waitingMessages";
import {
  FAILURES_TO_DISABLE, MISSES_TO_STOP_SCHEDULE, RUN_ERROR_MAX_LENGTH, RUN_START_TIMEOUT_MS,
} from "../src/features/bots/limits";
import { HANDOFF_ENDS } from "../src/features/bots/refusals";

/** How a bot run ends (ADR 0017): on its own, or with its message. */

export type RunEnd =
  | { status: "completed" }
  | { status: "failed"; error: string }
  | { status: "stopped"; stoppedBy: typeof botRunStoppedByValidator.type };

// Here and not in `botRuns.ts`: that file and `bots.ts` import each other, so
// whichever loads second would still be empty when the other reads its validators.
export const stoppedRunValidator = v.object({
  runId: v.id("botRuns"),
  messageId: v.optional(v.id("messages")),
  projectId: v.id("projects"),
});
export const stoppedRunsValidator = v.array(stoppedRunValidator);

/** Ends the run's hand-off if it is still waiting, so nothing starts from it any more. */
export async function refuseHandoff(ctx: MutationCtx, { _id, handoff }: Doc<"botRuns">, reason: string) {
  if (handoff?.status !== "waiting") return;
  await ctx.db.patch("botRuns", _id, {
    handoff: { ...handoff, status: "refused", reason: reason.slice(0, RUN_ERROR_MAX_LENGTH) },
  });
}

/**
 * The one place a run leaves "running". False when it had already ended: the first end wins.
 * Only a completed run hands work on, and only for as long as a start may take.
 * A message that waited for the run goes on however it ended (ADR 0020).
 */
export async function closeRun(ctx: MutationCtx, run: Doc<"botRuns">, end: RunEnd) {
  if (run.status !== "running") return false;
  await ctx.db.patch("botRuns", run._id, { ...end, endedAt: Date.now() });
  if (end.status !== "completed") await refuseHandoff(ctx, run, HANDOFF_ENDS.incomplete);
  else if (run.handoff) await ctx.scheduler.runAfter(RUN_START_TIMEOUT_MS, internal.botHandoffs.expire, { runId: run._id });
  await queueGoesOn(ctx, run.projectId);
  return true;
}

/**
 * Ends one run, read in the same transaction. Returns whether this call ended
 * it. Failures in a row switch the bot off; a run that was stopped or never
 * started counts neither way. A bot's schedule is stricter, because nobody
 * watches it: any of its runs that didn't complete counts, unless its owner stopped it.
 * Runs handed over by another bot are counted like that too, on their own, unless the owner decided it in a pipeline.
 */
export async function finishRun(ctx: MutationCtx, run: Doc<"botRuns">, end: RunEnd): Promise<boolean> {
  const ended = await closeRun(
    ctx,
    run,
    end.status === "failed" ? { ...end, error: end.error.slice(0, RUN_ERROR_MAX_LENGTH) } : end,
  );
  if (!ended) return false;
  // Trying a bot out neither switches it off nor clears what went wrong before.
  if (run.trial) return true;
  const bot = await ctx.db.get("bots", run.botId);
  if (!bot) return true;

  const started = run.startedAt !== undefined;
  if (started && end.status !== "stopped") {
    const consecutiveFailures = end.status === "failed" ? bot.consecutiveFailures + 1 : 0;
    await ctx.db.patch("bots", bot._id, {
      consecutiveFailures,
      ...(consecutiveFailures >= FAILURES_TO_DISABLE ? { enabled: false } : {}),
    });
  }

  const { schedule } = bot;
  const completed = started && end.status === "completed";
  const stoppedByOwner = end.status === "stopped" && end.stoppedBy !== "limit";
  if (run.trigger === "schedule" && schedule?.nextRunAt !== undefined && !stoppedByOwner) {
    const misses = completed ? 0 : schedule.misses + 1;
    await ctx.db.patch("bots", bot._id, {
      schedule: misses < MISSES_TO_STOP_SCHEDULE
        ? { ...schedule, misses }
        : { ...schedule, misses, nextRunAt: undefined, offReason: `${misses} scheduled runs in a row didn't finish.` },
    });
  }
  // A completed scheduled run says nothing here: it would hide that the handed-over ones never finish.
  if (completed ? run.trigger !== "schedule" : run.trigger === "handoff" && !run.pipelineRunId && !stoppedByOwner) {
    await ctx.db.patch("bots", bot._id, { handoffMisses: completed ? undefined : (bot.handoffMisses ?? 0) + 1 });
  }
  return true;
}

export const runOfMessage = (ctx: QueryCtx | MutationCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("botRuns")
    .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
    .unique();

/** Ends a bot's run, if it is still going, because its message is leaving "processing". */
export async function endBotRun(ctx: MutationCtx, run: Doc<"botRuns">, outcome: "ok" | "error" | "cancelled") {
  await finishRun(
    ctx,
    run,
    outcome === "ok"
      ? { status: "completed" }
      : outcome === "error"
        ? { status: "failed", error: "The run ended with an error. Its conversation says why." }
        : { status: "stopped", stoppedBy: "owner" },
  );
}
