import {
  ModelChoiceError,
  type RunModelChoice,
  isAutoChoice,
  validateModelChoice,
} from "@/features/ai-providers/server/resolve-run-model";
import { convex } from "@/lib/convex-client";
import { DISPATCH_FAILED_ERROR, DISPATCH_FAILED_MESSAGE, dispatchProcessMessage } from "@/lib/message-processor";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

type Refusal = { started: false; code: string; error: string; status: number };
type BotStart = { started: true; runId: Id<"botRuns">; messageId: Id<"messages"> } | Refusal;

const refused = (code: string, error: string, status = 409): Refusal => ({ started: false, code, error, status });

type BotModel = Doc<"bots">["model"];
type BotModelCheck =
  | { runModel: RunModelChoice; refusal?: undefined }
  | { runModel?: undefined; refusal: Refusal };

/**
 * The model of a bot's run, checked like a user's send. There is no fallback: a
 * bot whose own key was deleted must not run on the platform's, which would
 * spend its owner's credits, and one whose platform model is gone must not run
 * on the catalog's default, which may cost more. Promo runs are for people.
 */
async function checkBotModel(args: { internalKey: string; userId: string; model: BotModel }): Promise<BotModelCheck> {
  try {
    const { promoKind, ...runModel } = await validateModelChoice(args);
    if (!isAutoChoice(args.model) && runModel.modelId !== args.model.modelId) {
      return { refusal: refused("bot_model_unavailable", "The model this bot uses is no longer available. Pick another model for this bot.") };
    }
    if (promoKind) {
      return { refusal: refused("bot_promo_model", "Bots can't use promo models. Pick another model for this bot.", 403) };
    }
    return { runModel };
  } catch (error) {
    // Anything else is an outage: a retry goes on, or `closeUnstarted` ends the run if there is one.
    if (!(error instanceof ModelChoiceError)) throw error;
    const reason = error.code === "key_not_found"
      ? "The API key this bot runs on was deleted. Pick another model or key for this bot."
      : error.message;
    return { refusal: refused(error.code ?? "model_unavailable", reason, error.status) };
  }
}

/**
 * Starts a bot (ADR 0017): admits the run, gives it a conversation and sends it
 * to the agent like any message. Retry with the same `dedupeKey` as often as
 * needed: there is one run and one message, and every start sends the same
 * event id, which Inngest runs once.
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
  const checkModel = (model: BotModel) => checkBotModel({ internalKey, userId: args.ownerId, model });

  // Before a new run is written, so a refusal leaves nothing behind.
  const model = await convex.query(api.botRuns.modelForStart, { internalKey, ...args });
  if (model) {
    const { refusal } = await checkModel(model);
    if (refusal) return refusal;
  }

  const run = await convex.mutation(api.botRuns.admitBotRun, { internalKey, ...args });
  if (!run.admitted) return refused(run.reason, run.message);
  const { runId } = run;
  if (run.status === "failed" || run.status === "stopped") {
    return refused("run_ended", run.error ?? "This run was stopped.");
  }

  let opened = run.opened ?? null;
  if (!opened) {
    // Again: the bot, its key or the credits may have changed before the run was admitted.
    const { runModel, refusal } = await checkModel(run.model);
    if (refusal) {
      await convex.mutation(api.botRuns.endRun, { internalKey, runId, end: { status: "failed", error: refusal.error } });
      return refusal;
    }
    opened = await convex.mutation(api.botRuns.openRun, { internalKey, runId, runModel });
    if (!opened) return refused("run_ended", "This run ended before it could start.");
  }

  const { runModel, ...ids } = opened;
  const started: BotStart = { started: true, runId, messageId: ids.messageId };
  if (run.status === "completed") return started;
  try {
    // Sent by every start, because the one that opened the run may have died before its send.
    // No text: the bot's instructions are the request. No mode: bots never swarm.
    await dispatchProcessMessage({
      internalKey, ...ids, ownerId: args.ownerId, message: "", model: runModel, eventId: `bot-run-${runId}`,
    });
  } catch (error) {
    console.error("[bots] failed to send a bot's run", { runId }, error);
    // If this fails too, the run stays "running" and a retry sends it again.
    const ended = await convex.mutation(api.botRuns.failUnsentRun, {
      internalKey, runId, error: DISPATCH_FAILED_ERROR, reply: DISPATCH_FAILED_MESSAGE,
    });
    if (ended) return refused("dispatch_failed", DISPATCH_FAILED_ERROR, 502);
  }
  return started;
}
