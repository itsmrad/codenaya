import type { Doc } from "../../../convex/_generated/dataModel";
import { isPlanReply, splitKeptText } from "./shared";

export type ChatReply = Doc<"messages">;

/** As on the web: a plan-mode run also answers questions, and a lead chat only plans. */
export const canBuildPlan = (message: ChatReply, lead: boolean) =>
  !lead && message.mode === "plan" && isPlanReply(message.content);

/** The latest reply of the work: a question asked beside a run stands under it (ADR 0024). */
export const lastReplyId = (messages: ChatReply[]) =>
  messages.findLast(({ role, aside }) => role === "assistant" && !aside)?._id;

/** The prompt before this reply, resent as it was: a side question stays beside the run. */
export const retryRequest = (messages: ChatReply[], replyId: ChatReply["_id"]) => {
  const before = messages.slice(0, messages.findIndex(({ _id }) => _id === replyId));
  const prompt = before.findLast(({ role, steeredInto }) => role === "user" && !steeredInto);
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
