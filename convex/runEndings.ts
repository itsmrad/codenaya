import { closeOpenSteps } from "../src/features/conversations/agent-steps";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { recordRunFinished } from "./activationEvents";
import { closeOpenTasks } from "./agentTasks";
import { endBotRun, runOfMessage } from "./botRunEnd";
import { readRun } from "./messageSteps";

/**
 * The one place a reply ends: completed, failed, stopped or lost. In the
 * caller's transaction it records the run's outcome, moves the live steps to
 * the message with those still open closed, and stores the final status with
 * whatever `fields` the ending writes.
 * A bot's run ends with its reply (ADR 0017).
 * The first ending stands: callers skip a reply that is no longer processing.
 */
export async function endRun(
  ctx: MutationCtx,
  message: Doc<"messages">,
  outcome: "ok" | "error" | "cancelled",
  fields: Partial<Pick<Doc<"messages">, "content" | "stuck" | "suggestions" | "firstBuild" | "completedAt">> = {},
) {
  const completedAt = fields.completedAt ?? Date.now();
  const botRun = await runOfMessage(ctx, message._id);
  // Before the patch: it only counts a reply that is still processing.
  await recordRunFinished(ctx, message, outcome, { byBot: botRun !== null });
  if (botRun) await endBotRun(ctx, botRun, outcome);
  const { live, steps } = await readRun(ctx, message);
  await ctx.db.patch("messages", message._id, {
    ...fields,
    status: outcome === "cancelled" ? "cancelled" : "completed",
    completedAt,
    ...(steps ? { steps: closeOpenSteps(steps, outcome === "error", completedAt) } : {}),
  });
  if (live) await ctx.db.delete("runLive", live._id);
  // A cancelled run's open rows stay as they are: the board shows them Cancelled, not Error.
  if (outcome !== "cancelled") await closeOpenTasks(ctx, message._id);
}
