import type { Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import type { messageStepValidator } from "./schema";

// Keeps each agent's step trail and document bounded on long runs.
export const MAX_MESSAGE_STEPS = 100;
type MessageStep = Infer<typeof messageStepValidator>;

/**
 * A reply's steps: its live row's while it runs, else its own. A run in flight
 * when `runLive` was deployed has no row until its next step.
 */
export async function readRun(ctx: QueryCtx, message: Doc<"messages">) {
  const live = await ctx.db
    .query("runLive")
    .withIndex("by_messageId", (q) => q.eq("messageId", message._id))
    .unique();
  return { live, steps: live?.steps ?? message.steps };
}

/** The text a running reply is writing, if any. */
export const readLiveText = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("runText")
    .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
    .unique();

/** Merge by tool call id, preserving omitted fields and the original start. */
export function mergeMessageSteps(existing: MessageStep[], incoming: MessageStep[]): MessageStep[] {
  const steps = [...existing];
  for (const step of incoming) {
    const index = steps.findIndex((recorded) => recorded.id === step.id);
    if (index === -1) {
      steps.push(step);
    } else {
      steps[index] = { ...steps[index], ...step, startedAt: steps[index].startedAt };
    }
  }
  return steps.slice(-MAX_MESSAGE_STEPS);
}
