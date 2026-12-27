import { MAX_QUEUED_MESSAGES } from "../src/features/conversations/message-queue";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/**
 * What starts by itself after a run or an import (ADR 0020), for the queue and
 * for the bot runs it waits for. Apart from `messageQueue.ts`, which loads `botRuns.ts`:
 * `botRunEnd.ts` has to load before that.
 */

/** Most messages that wait in one project, over all its conversations. */
export const MAX_QUEUED_PER_PROJECT = 50;

/** How long after a run's end the next one may take to start before the queue pauses. */
const START_TIMEOUT_MS = 90_000;

/** The project's messages that start by themselves, first one first. */
export const goingOn = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("queuedMessages")
    .withIndex("by_projectId_and_paused_and_position", (q) => q.eq("projectId", projectId).eq("paused", undefined));

/** What waits in one conversation, first one first. */
export const waitingIn = (ctx: QueryCtx, conversationId: Id<"conversations">) =>
  ctx.db
    .query("queuedMessages")
    .withIndex("by_conversationId_and_position", (q) => q.eq("conversationId", conversationId))
    // And a goal's next round, which is always the last.
    .take(MAX_QUEUED_MESSAGES + 1);

/** Everything that waits in a project, paused or not: the user's own, and a goal's next round on top. */
export const waitingInProject = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("queuedMessages")
    .withIndex("by_projectId_and_paused_and_position", (q) => q.eq("projectId", projectId))
    .take(MAX_QUEUED_PER_PROJECT + 1);

/**
 * Whether the run or import that just ended has a message to start. If nothing starts
 * it (the agent service is down), the queue pauses instead of waiting unseen.
 */
export async function queueGoesOn(ctx: MutationCtx, projectId: Id<"projects">) {
  const first = await goingOn(ctx, projectId).first();
  if (!first) return false;
  await ctx.scheduler.runAfter(START_TIMEOUT_MS, internal.messageQueue.pauseUnstarted, { queuedId: first._id });
  return true;
}
