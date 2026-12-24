import { AUTO_MODEL_ID, autoMinRunCredits } from "../ai-providers/auto-route";
import { resolveCatalogModel } from "../ai-providers/platform";
import { modelIdsFor } from "../ai-providers/registry";
import { MIN_SWARM_CREDITS, minRunCredits } from "../billing/credits";
import { AI_PROVIDERS_SETTINGS_URL, BILLING_SETTINGS_URL } from "../billing/settings-urls";
import { type usageView, formatResetTime } from "../billing/usage";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { type AgentModelChoice, nextTier } from "./agent-models";
import { AGENT_FAILURE_MESSAGE, BUILD_NOT_BUILT_NOTE, OUT_OF_CREDITS_REPLY } from "./failed-run-reply";
import { SWARM_MODE } from "./plan-mode";
import { type RunEnding, endingOf } from "./run-ending";
import { progressOfReply, progressSummary } from "./run-progress";

/**
 * Why a run ended before it was done, and what the chat offers to do about it.
 * Pure, so the web and the phone say and offer the same.
 */

type CreditUsage = ReturnType<typeof usageView>;

/** What the card's button does. */
export type EndingAction =
  | { kind: "retry"; label: string }
  /** Starts a new run that knows what this one got done. */
  | { kind: "continue"; label: string }
  /** Sends this as the user's message. */
  | { kind: "send"; label: string; message: string }
  | { kind: "model"; label: string }
  /** `billing`: only useful while billing is on. */
  | { kind: "link"; label: string; href: string; billing?: true };

const TRY_AGAIN: EndingAction = { kind: "retry", label: "Try again" };
const CONTINUE: EndingAction = { kind: "continue", label: "Continue" };
/** In place of the billing page while that has nothing to offer: the way on that the reason names too. */
const OWN_KEY: Extract<EndingAction, { kind: "link" }> = { kind: "link", label: "Use your own key", href: AI_PROVIDERS_SETTINGS_URL };

const CRASHED = "Something went wrong, so this run ended early. Files it already changed are kept.";

interface EndingRow {
  /** Unset: the reply gives the reason itself, and the card takes it over. */
  text?: string;
  /** The reply's note about the build says the same, so it is left out while the card is there. */
  replacesBuildNote?: true;
  action: EndingAction;
  /** With nothing done there is nothing to go on from: Try again instead. */
  needsProgress?: true;
}

const ROWS: Record<RunEnding | "stopped", EndingRow> = {
  stopped: { text: "This run was stopped. Files it already changed are kept.", action: CONTINUE, needsProgress: true },
  error: { action: CONTINUE, needsProgress: true },
  undone: { text: "The changes of this run were undone.", action: TRY_AGAIN },
  step_limit: {
    text: "This run reached its step limit, so the work may not be finished. Files it already changed are kept.",
    action: CONTINUE,
  },
  cut_off: { text: "The answer got too long for the model and was cut off.", action: CONTINUE },
  credits: { action: { kind: "link", label: "Get credits", href: BILLING_SETTINGS_URL, billing: true } },
  // The reply says which limit, and where to change it.
  run_limit: { action: CONTINUE },
  account: { action: { kind: "link", label: "Open billing", href: BILLING_SETTINGS_URL, billing: true } },
  key: { action: { kind: "link", label: "Open AI providers", href: AI_PROVIDERS_SETTINGS_URL } },
  refused: { action: { kind: "model", label: "Pick another model" } },
  build_failed: {
    text: "The build check still finds errors, so the preview may not work yet.",
    replacesBuildNote: true,
    action: { kind: "send", label: "Fix the build", message: "Fix the errors the build check found." },
  },
  build_unverified: {
    text: "The build was not checked after the last changes, so the preview may not work yet.",
    replacesBuildNote: true,
    action: { kind: "send", label: "Check the build", message: "Check the build." },
  },
};

/** The last paragraph of a reply, about the build. */
const BUILD_NOTE = /(?:^|\n\n)\*\*Build check:\*\*[^\n]*$/;

/** The reason a run was refused or stopped is its reply's last paragraph, before a note about the build. */
const splitReason = (content: string) => {
  const [buildNote = ""] = BUILD_NOTE.exec(content) ?? [];
  const paragraphs = content.replace(BUILD_NOTE, "").split("\n\n");
  const reason = paragraphs.pop() ?? "";
  return { reason, rest: (paragraphs.join("\n\n") + buildNote).trim() };
};

/** A key's failure names the page to fix it on as a Markdown link, which is the card's button. */
const KEY_LINK = / Update it in \[[^\]]*\]\([^)]*\) and try again\./;

/**
 * What the card says and does under this reply, and what is left of the reply's
 * `content`, so nothing is said twice. Null for a run that finished, still goes
 * on, went in circles (it has its own card), or that no button can help.
 * `forgotten`: the agent's memory was cleared after this run, so it can't go on
 * from it, and gets the request again.
 */
export const endingCard = (
  message: Pick<Doc<"messages">, "status" | "content" | "stuck" | "ending" | "steps">,
  content = message.content,
  credits?: RunCredits,
  forgotten = false,
) => {
  if (message.status === "processing" || message.stuck) return null;
  const ending = endingOf(message) ?? (message.status === "cancelled" ? "stopped" : undefined);
  if (!ending || (ending === "build_unverified" && message.content.endsWith(BUILD_NOT_BUILT_NOTE))) return null;
  const { text, replacesBuildNote, needsProgress, action: usual } = ROWS[ending];
  const progress = progressOfReply(message);
  const action = (needsProgress && !progress) || (forgotten && usual.label === CONTINUE.label) ? TRY_AGAIN : usual;
  const done = progress && progressSummary(progress);
  if (text) return { text, done, rest: replacesBuildNote ? content.replace(BUILD_NOTE, "") : content, action };
  const { reason, rest } = splitReason(content);
  if (ending === "credits" && credits?.back) {
    return {
      text: progress
        ? "You ran out of credits before this run was done. You can go on now."
        : "You didn't have enough credits for this run. You can start it now.",
      done,
      rest,
      action: progress && !forgotten ? CONTINUE : TRY_AGAIN,
    };
  }
  if (reason === OUT_OF_CREDITS_REPLY && credits?.resetsAt) {
    return { text: `${reason} They reset ${formatResetTime(credits.resetsAt)}.`, done, rest, action };
  }
  return {
    text: !reason || reason === AGENT_FAILURE_MESSAGE ? CRASHED : reason.replace(KEY_LINK, ""),
    done,
    rest,
    action,
  };
};

/** The action as offered where there is nothing to buy: while billing is off, and on the phone. */
export const withoutBilling = (action: EndingAction): EndingAction =>
  action.kind === "link" && action.billing ? OWN_KEY : action;

export interface RunCredits {
  back: boolean;
  resetsAt?: number;
}

type Platform = {
  models: NonNullable<Parameters<typeof autoMinRunCredits>[0]>;
  defaultModelId: string;
};

/** What starting a run on Codenaya AI takes. The server checks every send. */
export const creditsNeeded = (platform: Platform, modelId?: string, swarm = false) => {
  if (swarm) return MIN_SWARM_CREDITS;
  if (modelId === AUTO_MODEL_ID) return autoMinRunCredits(platform.models);
  return minRunCredits(modelId ? resolveCatalogModel(platform, modelId).pricing : undefined);
};

/** For a run that ended without credits: whether it can go on now, and otherwise when credits come back by themselves. */
export const creditsFor = (
  reply: Pick<Doc<"messages">, "status" | "content" | "stuck" | "ending" | "steps" | "mode">,
  picked: AgentModelChoice,
  usage: CreditUsage | undefined,
  platform: Platform,
): RunCredits => {
  // Runs on the user's own key use none.
  if (picked.keyId) return { back: true };
  if (!usage || usage.blocked) return { back: false };
  const { left, period, dayResetsAt, monthResetsAt } = usage;
  const swarm = reply.mode === SWARM_MODE && !progressOfReply(reply);
  return {
    back: left >= creditsNeeded(platform, picked.modelId, swarm),
    resetsAt: period === "today" ? dayResetsAt : period === "this month" ? monthResetsAt : undefined,
  };
};

/**
 * The model a reply's run had, for a "Continue" on Auto, which goes by the words:
 * these say nothing about the work. Undefined leaves it to the picker.
 */
export const keptModel = (
  reply: Pick<Doc<"messages">, "runModel">,
  picked: AgentModelChoice,
  usage: CreditUsage | undefined,
  platform: Platform,
): AgentModelChoice | undefined => {
  const { modelId, keyId } = reply.runModel ?? {};
  const keep =
    picked.modelId === AUTO_MODEL_ID &&
    !keyId &&
    platform.models.some((m) => m.id === modelId) &&
    // With too little left for it, Auto may still find a cheaper one.
    (!usage || usage.left >= creditsNeeded(platform, modelId));
  return keep && modelId ? { modelId } : undefined;
};

/**
 * What a stuck run's retry runs on (#306): one tier up, on the run's key or the
 * platform, whichever served it, and only when that one offers the model.
 */
export const stuckStepUp = (
  runModel: Doc<"messages">["runModel"],
  keys: readonly (Parameters<typeof modelIdsFor>[0] & { _id: Id<"aiProviderKeys"> })[] | undefined,
  platform: Platform,
) => {
  const next = runModel && nextTier(runModel.modelId);
  if (!next) return undefined;
  const key = runModel.keyId && keys?.find((k) => k._id === runModel.keyId);
  const offered = runModel.keyId
    ? Boolean(key && modelIdsFor(key).includes(next.id))
    : platform.models.some((m) => m.id === next.id);
  if (!offered) return undefined;
  const choice: AgentModelChoice = { ...(runModel.keyId ? { keyId: runModel.keyId } : {}), modelId: next.id };
  return { ...next, choice };
};
