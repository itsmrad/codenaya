import { CHATGPT_PROVIDER } from "@/features/ai-providers/registry";
import { platformCatalog } from "@/features/ai-providers/server/platform-model";
import {
  ModelChoiceError,
  type RunModelChoice,
  isAutoChoice,
  validateModelChoice,
} from "@/features/ai-providers/server/resolve-run-model";
import { minRunCredits } from "@/features/billing/credits";
import { readPlatformPermission } from "@/features/billing/server/platform-permission";
import { convex } from "@/lib/convex-client";
import { DISPATCH_FAILED_ERROR, DISPATCH_FAILED_MESSAGE, dispatchProcessMessage } from "@/lib/message-processor";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { ON_HOLD_REFUSAL } from "../refusals";

/** `auto`: the refused model was Auto's pick of the moment, not the owner's. */
type Refusal = { started: false; code: string; error: string; status: number; auto?: boolean };
export type BotStart = { started: true; runId: Id<"botRuns">; messageId: Id<"messages"> } | Refusal;

const refused = (code: string, error: string, status = 409): Refusal => ({ started: false, code, error, status });

type BotModel = Doc<"bots">["model"];
type Trigger = NonNullable<Doc<"botRuns">["trigger"]>;
type BotModelCheck =
  | { runModel: RunModelChoice; refusal?: undefined }
  | { runModel?: undefined; refusal: Refusal };

/**
 * The model of a bot's run, checked like a user's send. There is no fallback: a
 * bot whose own key was deleted must not run on the platform's, which would
 * spend its owner's credits, and one whose platform model is gone must not run
 * on the catalog's default, which may cost more. Promo runs are for people.
 * A `creditsPerRun` below one average step would only be overrun. An account on
 * hold may still use its own key by hand, but nothing starts there by itself,
 * on a schedule or from another bot.
 */
async function checkBotModel({ creditsPerRun, trigger, ...args }: {
  internalKey: string; userId: string; model: BotModel; creditsPerRun: number; trigger: Trigger;
}): Promise<BotModelCheck> {
  try {
    const { promoKind, ...runModel } = await validateModelChoice(args);
    if (!isAutoChoice(args.model) && runModel.modelId !== args.model.modelId) {
      return { refusal: refused("bot_model_unavailable", "The model this bot uses is no longer available. Pick another model for this bot.") };
    }
    if (promoKind) {
      return { refusal: refused("bot_promo_model", "Bots can't use promo models. Pick another model for this bot.", 403) };
    }
    const { internalKey, userId } = args;
    if (runModel.keyId) {
      const key = await convex.query(api.system.getAiProviderKeyForUser, { internalKey, userId, keyId: runModel.keyId });
      // OpenAI's rules say nothing of runs its user isn't there for, so there are none (ADR 0025).
      if (key?.provider === CHATGPT_PROVIDER) {
        return { refusal: refused("bot_chatgpt_plan", "Bots can't run on a ChatGPT plan. Pick another model for this bot.") };
      }
      if (key?.status === "invalid") {
        return { refusal: refused("bot_key_invalid", "The provider rejected the API key this bot runs on. Update the key, or pick another model for this bot.") };
      }
      if (trigger !== "manual" && (await readPlatformPermission({ internalKey, userId })).reason === "on_hold") {
        return { refusal: refused("account_on_hold", ON_HOLD_REFUSAL, 402) };
      }
      return { runModel };
    }
    const { pricing } = (await platformCatalog(internalKey)).models.find(({ id }) => id === runModel.modelId) ?? {};
    // Refused by `validateModelChoice` already where credits are enforced. Without a price no limit can hold.
    if (!pricing) {
      return { refusal: refused("model_pricing_unavailable", "This model has no price, so a bot can't keep to its credit limit with it. Pick another model for this bot.") };
    }
    const needed = minRunCredits(pricing);
    if (creditsPerRun < needed) {
      return { refusal: refused("bot_limit_too_low", `This bot's model needs about ${needed} credits to start, and the bot may use ${creditsPerRun} per run. Raise the limit or pick a cheaper model for this bot.`) };
    }
    return { runModel };
  } catch (error) {
    // Anything else is an outage: a retry goes on, or `closeUnstarted` ends the run if there is one.
    if (!(error instanceof ModelChoiceError)) throw error;
    if (error.code !== "key_not_found") {
      return { refusal: refused(error.code ?? "model_unavailable", error.message, error.status) };
    }
    // `validateModelChoice` takes a lookup that failed for a deleted key. Ask again: an outage throws here.
    const { internalKey, userId, model: { keyId } } = args;
    if (keyId && (await convex.query(api.system.getAiProviderKeyForUser, { internalKey, userId, keyId }))) throw error;
    return { refusal: refused(error.code, "The API key this bot runs on was deleted. Pick another model or key for this bot.", error.status) };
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
export async function startBotRun({ internalKey, message = "", ...args }: {
  internalKey: string;
  botId: string;
  ownerId: string;
  dedupeKey: string;
  trigger: Trigger;
  /** The run handing work to this one, and its brief: the engine quotes that as data. */
  parentRunId?: Id<"botRuns">;
  message?: string;
  /** By hand only: the bot reads and changes nothing. */
  trial?: true;
  /** Its first stage only. */
  pipelineRunId?: Id<"botPipelineRuns">;
}): Promise<BotStart> {
  const { trigger, botId, ownerId, dedupeKey } = args;
  const checkModel = async (model: BotModel, creditsPerRun: number): Promise<BotModelCheck> => {
    const check = await checkBotModel({ internalKey, userId: ownerId, model, creditsPerRun, trigger });
    return check.refusal ? { refusal: { ...check.refusal, auto: isAutoChoice(model) } } : check;
  };

  // Before a new run is written, so a refusal leaves nothing behind.
  const planned = await convex.query(api.botRuns.modelForStart, { internalKey, botId, ownerId, dedupeKey });
  if (planned) {
    const { creditsPerRun, ...model } = planned;
    const { refusal } = await checkModel(model, creditsPerRun);
    if (refusal) return refusal;
  }

  const run = await convex.mutation(api.botRuns.admitBotRun, { internalKey, ...args });
  if (!run.admitted) return refused(run.reason, run.message);
  const { runId } = run;
  // A run that reached its limit did its work and left its reply, like a completed one.
  const done = run.status === "completed" || run.stoppedBy === "limit";
  if (!done && run.status !== "running") {
    return refused("run_ended", run.error ?? "This run was stopped.");
  }

  let opened = run.opened ?? null;
  if (!opened) {
    // Again: the bot, its key or the credits may have changed before the run was admitted.
    const { runModel, refusal } = await checkModel(run.model, run.reservedCredits);
    if (refusal) {
      const ended = await convex.mutation(api.botRuns.failUnsentRun, {
        internalKey, runId, error: refusal.error, reply: refusal.error,
      });
      // Another start of this run got it going meanwhile: answer with that one.
      return ended ? refusal : startBotRun({ internalKey, message, ...args });
    }
    opened = await convex.mutation(api.botRuns.openRun, { internalKey, runId, runModel });
    if (!opened) return refused("run_ended", "This run ended before it could start.");
  }

  const { runModel, ...ids } = opened;
  const started: BotStart = { started: true, runId, messageId: ids.messageId };
  if (done) return started;
  try {
    // Sent by every start, because the one that opened the run may have died before its send.
    // The bot's instructions are the request, whatever the text. No mode: bots never swarm.
    await dispatchProcessMessage({
      internalKey, ...ids, ownerId, message, model: runModel, eventId: `bot-run-${runId}`,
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
