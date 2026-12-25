import { v } from "convex/values";

import { mutation } from "./_generated/server";
import { verifyAuth } from "./auth";
import { botsEnabled } from "./botRuns";
import { getOwnedBot } from "./bots";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { botScheduleValidator } from "./schema";
import { RUN_ERROR_MAX_LENGTH, SCHEDULE_BATCH_SIZE, SCHEDULE_MAX_LATE_MS, SCHEDULE_READ_SIZE } from "../src/features/bots/limits";
import { nextRunAt, validateSchedule } from "../src/features/bots/schedule";

/**
 * When bots start by themselves (ADR 0017). The tick in the app claims what is
 * due here and starts it with `startBotRun`. None of this touches a bot's
 * `updatedAt`, which is its owner's last edit of what the bot does.
 */

/** Sets a bot's schedule and switches it on or off. The first run is the next due time, never now. */
export const set = mutation({
  args: { botId: v.id("bots"), on: v.boolean(), schedule: botScheduleValidator },
  returns: v.null(),
  handler: async (ctx, { botId, on, schedule }) => {
    const identity = await verifyAuth(ctx);
    const { bot } = await getOwnedBot(ctx, botId, identity.subject);
    const error = validateSchedule(schedule);
    if (error) throw appError("INVALID_ARGUMENT", error);

    const wasOn = bot.schedule?.nextRunAt !== undefined;
    await ctx.db.patch("bots", botId, {
      schedule: {
        ...schedule,
        nextRunAt: on ? nextRunAt(schedule, Date.now()) : undefined,
        // A new time for a schedule that is on doesn't forget its misses.
        misses: wasOn ? bot.schedule!.misses : 0,
        lastSkip: bot.schedule?.lastSkip,
      },
    });
    return null;
  },
});

/**
 * Claims the due times that have come: each bot's moves to its next one in the
 * future, however many were missed, so no other tick gets it and downtime
 * can't cause a burst. Returns the bots to start; a due time that is too old
 * is skipped, and so is a bot that is switched off. Bots left over when the
 * batch is full keep their due time for the next tick.
 */
export const claimDue = mutation({
  args: { internalKey: v.string() },
  returns: v.array(v.object({ botId: v.id("bots"), ownerId: v.string(), dueAt: v.number() })),
  handler: async (ctx, { internalKey }) => {
    validateInternalKey(internalKey);
    if (!botsEnabled()) return [];

    const now = Date.now();
    const bots = await ctx.db
      .query("bots")
      // Above 0 leaves out the bots without one, which sort first.
      .withIndex("by_schedule_nextRunAt", (q) => q.gt("schedule.nextRunAt", 0).lte("schedule.nextRunAt", now))
      .take(SCHEDULE_READ_SIZE);

    const claimed = [];
    for (const { _id: botId, ownerId, enabled, schedule, projectId } of bots) {
      if (claimed.length === SCHEDULE_BATCH_SIZE) break;
      const dueAt = schedule!.nextRunAt!;
      const tooLate = now - dueAt > SCHEDULE_MAX_LATE_MS;
      const project = await ctx.db.get("projects", projectId);
      // Archived: move the due time on, but do not start. Restore then waits for the next future time.
      const archived = project?.archivedAt !== undefined;
      await ctx.db.patch("bots", botId, {
        schedule: {
          ...schedule!,
          nextRunAt: nextRunAt(schedule!, now),
          ...(enabled && tooLate ? { lastSkip: { at: dueAt, reason: "Codenaya couldn't start it on time." } } : {}),
        },
      });
      if (enabled && !tooLate && !archived) claimed.push({ botId, ownerId, dueAt });
    }
    return claimed;
  },
});

/** Records why a due time started nothing. `switchOff` when only the owner can fix it. */
export const recordSkip = mutation({
  args: { internalKey: v.string(), botId: v.id("bots"), dueAt: v.number(), reason: v.string(), switchOff: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { internalKey, botId, dueAt, switchOff, ...args }) => {
    validateInternalKey(internalKey);
    const schedule = (await ctx.db.get("bots", botId))?.schedule;
    // Deleted or switched off since: nothing left to say.
    if (schedule?.nextRunAt === undefined) return null;
    const reason = args.reason.slice(0, RUN_ERROR_MAX_LENGTH);
    await ctx.db.patch("bots", botId, {
      schedule: {
        ...schedule,
        lastSkip: { at: dueAt, reason },
        ...(switchOff ? { nextRunAt: undefined, offReason: reason } : {}),
      },
    });
    return null;
  },
});
