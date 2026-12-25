import type { Doc } from "../../../convex/_generated/dataModel";
import {
  AUTO_MODEL_ID,
  type AgentModelChoice,
  CONTINUE_MESSAGE,
  type RunCredits,
  SWARM_MODE,
  endingCard,
  isPlanReply,
  keptModel,
  splitKeptText,
  withoutBilling,
} from "./shared";

export type ChatReply = Doc<"messages">;

/** As on the web: a plan-mode run also answers questions, and a lead chat only plans. */
export const canBuildPlan = (message: ChatReply, lead: boolean) =>
  !lead && message.mode === "plan" && isPlanReply(message.content);

/** The latest reply of the work: a question asked beside a run stands under it (ADR 0024). */
export const lastReplyId = (messages: ChatReply[]) =>
  messages.findLast(({ role, aside }) => role === "assistant" && !aside)?._id;

/**
 * The prompt before this reply, resent as it was: a side question stays beside the run.
 * `forgotten`: the agent no longer knows what it would continue, so the request before that.
 */
export const retryRequest = (messages: ChatReply[], replyId: ChatReply["_id"], forgotten = false) => {
  const before = messages.slice(0, messages.findIndex(({ _id }) => _id === replyId));
  const prompt = before.findLast(
    ({ role, steeredInto, content }) => role === "user" && !steeredInto && !(forgotten && content === CONTINUE_MESSAGE),
  );
  return (
    prompt && {
      content: prompt.content,
      images: prompt.images,
      elements: prompt.elements,
      delivery: prompt.aside ? ("aside" as const) : undefined,
    }
  );
};

/** As on the web: the text an ended run left unfinished stands where the reply would, not in the run. */
export const replyParts = (message: ChatReply) => {
  const { steps, keptText } = splitKeptText(message.steps ?? []);
  const note =
    message.status !== "cancelled" ? undefined : keptText ? "The run was stopped here." : steps.length === 0 ? "Request cancelled" : undefined;
  return { steps, keptText, note };
};

/**
 * A new run that goes on where this reply's run ended, with the request's
 * pictures and elements again. A swarm goes on as a normal build.
 */
export const continueRequest = (messages: ChatReply[], replyId: ChatReply["_id"]) => {
  const prompt = retryRequest(messages, replyId);
  const mode = messages.find(({ _id }) => _id === replyId)?.mode;
  return prompt && { ...prompt, content: CONTINUE_MESSAGE, mode: mode === SWARM_MODE ? undefined : mode };
};

/** The web's card under a reply that ended early. The phone sells nothing, as the web with billing off. */
export const replyEnding = (message: ChatReply, content: string, credits?: RunCredits, forgotten?: boolean) => {
  const ending = endingCard(message, content, credits, forgotten);
  return ending && { ...ending, action: withoutBilling(ending.action) };
};

/**
 * The model for a "Continue": as on the web, on Auto the one the reply's run had,
 * since these words say nothing about the work. Undefined leaves it to the picker.
 */
export const continueModel = (
  reply: Parameters<typeof keptModel>[0],
  agent: { model: AgentModelChoice; wantsAuto: boolean },
  usage: Parameters<typeof keptModel>[2],
  platform: Parameters<typeof keptModel>[3],
) => keptModel(reply, agent.wantsAuto ? { modelId: AUTO_MODEL_ID } : agent.model, usage, platform);
