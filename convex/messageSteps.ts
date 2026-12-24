import type { Infer } from "convex/values";
import { FILE_WRITE_TOOLS, STALLED_RUN_MS, lastRunActivity, turnHeartbeat } from "../src/features/conversations/agent-steps";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { messageStepValidator } from "./schema";

// Keeps each agent's step trail and document bounded on long runs: with the
// longest texts, 140 steps are close to Convex's 1 MiB per document. A run's
// diff reads the files it wrote from here, so those steps are dropped last.
export const MAX_MESSAGE_STEPS = 140;
/** The latest steps stay even when all older ones wrote files: they show what the run does now, and that it is alive. */
const RECENT_STEPS = 40;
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

/** Puts the text of a new turn or attempt in place of `row`. A new row, so its creation time is when that began. */
export async function replaceLiveText(
  ctx: MutationCtx,
  { _id: messageId, projectId }: Doc<"messages">,
  row: Doc<"runText"> | null,
  text: Pick<Doc<"runText">, "turn" | "attempt" | "start" | "text">,
) {
  if (row) await ctx.db.delete("runText", row._id);
  await ctx.db.insert("runText", { messageId, projectId, ...text, updatedAt: Date.now() });
}

/**
 * Moves the live text on to the turn after `turn`, whose text the caller records
 * as a step. A late write of that turn is then refused, and a repeated or late
 * record leaves the next turn's text alone. Attempts count from 0, so any
 * attempt of the next turn is newer than this row.
 */
export async function endLiveTurn(ctx: MutationCtx, message: Doc<"messages">, turn: number) {
  const row = await readLiveText(ctx, message._id);
  if (row && row.turn > turn) return;
  await replaceLiveText(ctx, message, row, { turn: turn + 1, attempt: -1, start: 0, text: "" });
}

/** Adds steps to a running reply's live row, which also shows the run is alive. */
export async function recordProgress(ctx: MutationCtx, message: Doc<"messages">, incoming: MessageStep[]) {
  const { live, steps } = await readRun(ctx, message);
  const now = Date.now();
  const progress = {
    steps: mergeMessageSteps(steps ?? [], incoming),
    heartbeatAt: now,
  };
  if (live) {
    await ctx.db.patch("runLive", live._id, progress);
  } else {
    await ctx.db.insert("runLive", { messageId: message._id, projectId: message.projectId, ...progress });
  }
  // For clients from before `runLive` (open tabs, installed phone apps): they
  // read only the message, and would call a long run stalled and let a send
  // cancel it. Remove once they are gone.
  const saved = message.steps ?? [];
  if (now - lastRunActivity(message._creationTime, saved) > STALLED_RUN_MS / 3) {
    await ctx.db.patch("messages", message._id, {
      steps: mergeMessageSteps(saved, [turnHeartbeat(now)]),
    });
  }
}

/** Merge by tool call id, preserving omitted fields and the original start. Over the limit, the oldest steps that wrote no file go first, then the oldest that did. */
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
  let over = steps.length - MAX_MESSAGE_STEPS;
  const recent = steps.length - RECENT_STEPS;
  const kept = steps.filter((step, index) => {
    if (over <= 0 || index >= recent || FILE_WRITE_TOOLS.has(step.tool ?? "")) return true;
    over -= 1;
    return false;
  });
  return kept.slice(-MAX_MESSAGE_STEPS);
}
