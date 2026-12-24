import type { AgentResult } from "@inngest/agent-kit";

/**
 * Empty replies in a row that end a run. The next request would be the same
 * one, so the model rarely does better, and the user pays for each.
 */
export const MAX_EMPTY_REPLIES = 2;

const isBlank = (content: string | { text: string }[]) =>
  (typeof content === "string" ? content : content.map(({ text }) => text).join("")).trim() === "";

/**
 * Empty replies in a row, counted in `onResponse`: no text and no tool call,
 * whether the model said nothing, refused, or was cut off before its first
 * word. Blank text is dropped, so it neither reads as an answer nor goes back
 * to a provider that rejects it.
 */
export const createEmptyReplies = () => {
  let inARow = 0;
  return {
    count(result: AgentResult) {
      result.output = result.output.filter((m) => m.type !== "text" || !isBlank(m.content));
      inARow = result.output.some((m) => m.type === "text" || m.type === "tool_call") ? 0 : inARow + 1;
    },
    /** The run gets nothing out of the model: stop asking. */
    get gaveUp() {
      return inARow >= MAX_EMPTY_REPLIES;
    },
  };
};
