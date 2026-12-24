import { type AgentStep, clampStepText, closeOpenSteps, sanitizeAgentText } from "../src/features/conversations/agent-steps";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { recordRunFinished } from "./activationEvents";
import { closeOpenTasks } from "./agentTasks";
import { endBotRun, runOfMessage } from "./botRunEnd";
import { mergeMessageSteps, readLiveText, readRun } from "./messageSteps";

/**
 * The step that keeps the text a run left unfinished, or none when the ended
 * reply already shows it. A run that answered can still end as an error
 * (stuck, build not verified): then the text is its content.
 */
function partialTextStep(text: Doc<"runText">, steps: AgentStep[], content: string): AgentStep[] {
  // A turn with tool calls is recorded once it is over, its text under the first
  // call's id. A call from before this text began belongs to an earlier turn.
  const recorded = steps.some(
    (step) => step.startedAt >= text._creationTime && steps.some(({ id }) => id === `thinking-${step.id}`),
  );
  if (recorded || sanitizeAgentText(content).includes(text.text.trim())) return [];
  return [{
    id: `partial-${text.turn}`,
    kind: "thinking",
    text: clampStepText(text.text),
    status: "done",
    startedAt: text._creationTime,
  }];
}

/**
 * The one place a reply ends: completed, failed, stopped or lost. In the
 * caller's transaction it records the run's outcome, moves the live steps to
 * the message with those still open closed, and stores the final status with
 * whatever `fields` the ending writes. Text a stopped or failed run left
 * unfinished becomes a step, never content, so it stays out of the next prompt.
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
  const text = await readLiveText(ctx, message._id);
  const partial = text && outcome !== "ok" ? partialTextStep(text, steps ?? [], fields.content ?? "") : [];
  await ctx.db.patch("messages", message._id, {
    ...fields,
    status: outcome === "cancelled" ? "cancelled" : "completed",
    completedAt,
    ...(steps || partial.length
      ? { steps: closeOpenSteps(mergeMessageSteps(steps ?? [], partial), outcome === "error", completedAt) }
      : {}),
  });
  if (live) await ctx.db.delete("runLive", live._id);
  if (text) await ctx.db.delete("runText", text._id);
  // A cancelled run's open rows stay as they are: the board shows them Cancelled, not Error.
  if (outcome !== "cancelled") await closeOpenTasks(ctx, message._id);
}
