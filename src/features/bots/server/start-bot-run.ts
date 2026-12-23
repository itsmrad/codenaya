import { ModelChoiceError, validateModelChoice } from "@/features/ai-providers/server/resolve-run-model";
import { convex } from "@/lib/convex-client";
import { DISPATCH_FAILED_ERROR, DISPATCH_FAILED_MESSAGE, dispatchProcessMessage } from "@/lib/message-processor";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type BotStart =
  | { started: true; runId: Id<"botRuns">; messageId: Id<"messages"> }
  | { started: false; code: string; error: string; status: number };

const refused = (code: string, error: string, status = 409): BotStart => ({ started: false, code, error, status });

/**
 * The model of a bot's run, checked like a user's send. There is no fallback: a
 * bot whose own key was deleted must not run on the platform's, which would
 * spend its owner's credits. Promo runs are for people.
 */
async function resolveBotModel(args: Parameters<typeof validateModelChoice>[0]) {
  const { promoKind, ...runModel } = await validateModelChoice(args);
  if (promoKind) throw new ModelChoiceError("Bots can't use promo models. Pick another model for this bot.", 403, "bot_promo_model");
  return runModel;
}

/**
 * Starts a bot (ADR 0017): admits the run, gives it a conversation and sends it
 * to the agent like any message. Retry with the same `dedupeKey` as often as
 * needed: only one call creates the run's message, and only that one sends it.
 *
 * `ownerId` is the signed-in user or the bot row's owner, never from a body or
 * an event. A bot that isn't theirs throws `NOT_FOUND`.
 */
export async function startBotRun({ internalKey, ...args }: {
  internalKey: string;
  botId: string;
  ownerId: string;
  dedupeKey: string;
}): Promise<BotStart> {
  const run = await convex.mutation(api.botRuns.admitBotRun, { internalKey, ...args });
  if (!run.admitted) return refused(run.reason, run.message);
  const { runId } = run;
  if (run.status === "failed" || run.status === "stopped") {
    return refused("run_ended", run.error ?? "This run was stopped.");
  }
  if (run.messageId) return { started: true, runId, messageId: run.messageId };

  const fail = (error: string) =>
    convex.mutation(api.botRuns.endRun, { internalKey, runId, end: { status: "failed", error } });

  let runModel;
  try {
    runModel = await resolveBotModel({ internalKey, userId: args.ownerId, model: run.model });
  } catch (error) {
    // Anything else is an outage: a retry goes on with this run, or `closeUnstarted` ends it.
    if (!(error instanceof ModelChoiceError)) throw error;
    const reason = error.code === "key_not_found"
      ? "The API key this bot runs on was deleted. Pick another model or key for this bot."
      : error.message;
    await fail(reason);
    return refused(error.code ?? "model_unavailable", reason, error.status);
  }

  const opened = await convex.mutation(api.botRuns.openRun, { internalKey, runId, runModel });
  if (!opened) return refused("run_ended", "This run ended before it could start.");
  const { created, ...ids } = opened;
  if (created) {
    try {
      // No text: the bot's instructions are the request. No mode: bots never swarm.
      await dispatchProcessMessage({ internalKey, ...ids, ownerId: args.ownerId, message: "", model: runModel });
    } catch (error) {
      console.error("[bots] failed to send a bot's run", { runId }, error);
      // The run first, so it records this reason and not its message's general one.
      await fail(DISPATCH_FAILED_ERROR);
      await convex.mutation(api.system.updateMessageContent, {
        internalKey, messageId: ids.messageId, content: DISPATCH_FAILED_MESSAGE, outcome: "error",
      });
      return refused("dispatch_failed", DISPATCH_FAILED_ERROR, 502);
    }
  }
  return { started: true, runId, messageId: ids.messageId };
}
