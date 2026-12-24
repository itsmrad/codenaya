import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { botRunStoppedByValidator } from "./schema";
import { FAILURES_TO_DISABLE, MISSES_TO_STOP_SCHEDULE, RUN_ERROR_MAX_LENGTH } from "../src/features/bots/limits";

/** How a bot run ends (ADR 0017): on its own, or with its message. */

export type RunEnd =
  | { status: "completed" }
  | { status: "failed"; error: string }
  | { status: "stopped"; stoppedBy: typeof botRunStoppedByValidator.type };

// Here and not in `botRuns.ts`: that file and `bots.ts` import each other, so
// whichever loads second would still be empty when the other reads its validators.
export const stoppedRunValidator = v.object({ runId: v.id("botRuns"), messageId: v.optional(v.id("messages")) });
export const stoppedRunsValidator = v.array(stoppedRunValidator);

/** The one place a run leaves "running". False when it had already ended: the first end wins. */
export async function closeRun(ctx: MutationCtx, run: Doc<"botRuns">, end: RunEnd) {
  if (run.status !== "running") return false;
  await ctx.db.patch("botRuns", run._id, { ...end, endedAt: Date.now() });
  return true;
}

/**
 * Ends one run, read in the same transaction. Returns whether this call ended
 * it. Failures in a row switch the bot off; a run that was stopped or never
 * started counts neither way. A bot's schedule is stricter, because nobody
 * watches it: any of its runs that didn't complete counts, unless its owner stopped it.
 */
export async function finishRun(ctx: MutationCtx, run: Doc<"botRuns">, end: RunEnd): Promise<boolean> {
  const ended = await closeRun(
    ctx,
    run,
    end.status === "failed" ? { ...end, error: end.error.slice(0, RUN_ERROR_MAX_LENGTH) } : end,
  );
  if (!ended) return false;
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
  const stoppedByOwner = end.status === "stopped" && end.stoppedBy !== "limit";
  if (run.trigger === "schedule" && schedule?.nextRunAt !== undefined && !stoppedByOwner) {
    const misses = started && end.status === "completed" ? 0 : schedule.misses + 1;
    await ctx.db.patch("bots", bot._id, {
      schedule: misses < MISSES_TO_STOP_SCHEDULE
        ? { ...schedule, misses }
        : { ...schedule, misses, nextRunAt: undefined, offReason: `${misses} scheduled runs in a row didn't finish.` },
    });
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
