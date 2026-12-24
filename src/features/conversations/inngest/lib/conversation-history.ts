import type { TextMessage } from "@inngest/agent-kit";

import { AGENT_FAILURE_MESSAGE, isFailedRunReply } from "../../failed-run-reply";

export { AGENT_FAILURE_MESSAGE };

/** Stored when a run finishes without an assistant text response. */
export const DEFAULT_REPLY_MESSAGE =
  "I processed your request. Let me know if you need anything else!";

/** Stands in for the reply of an earlier request that was stopped or failed. */
export const UNFINISHED_REPLY = "(This request was stopped or failed before it finished; no reply was given.)";

/** Stands in for the reply that is being written, for the question asked beside its run (ADR 0021). */
export const RUNNING_REPLY = "(Work on this request is going on right now, in another run. It has no reply yet.)";

/** A message as `system.getRecentMessages` returns it. */
interface StoredMessage {
  _id: string;
  role: "user" | "assistant";
  content: string;
  status?: "processing" | "completed" | "cancelled";
  /** The reply whose run read this message on the way. */
  steeredInto?: string;
  /** Asked, or answered, beside a run. */
  aside?: boolean;
}

const usableReply = ({ role, status, content }: StoredMessage) =>
  role === "assistant" &&
  (status ?? "completed") === "completed" &&
  content.trim() !== "" &&
  !isFailedRunReply(content);

/**
 * The conversation before the request this run answers, as chat messages,
 * oldest first: each user message with the reply it got, and with what was
 * added while that reply was written. A reply that was
 * cancelled, failed, or is still running becomes UNFINISHED_REPLY: the request
 * is kept (a "continue" after a stopped first build needs it), but the model
 * never reads failure text as its own answer. A question asked beside a run is
 * left out without its answer: it is no work to go on with. Attached images are not resent.
 */
export function priorTurns(
  messages: readonly StoredMessage[],
  currentMessageId: string,
): TextMessage[] {
  const end = messages.findIndex((msg) => msg._id === currentMessageId);
  const earlier = end === -1 ? messages : messages.slice(0, end);
  // The last user message is the request itself, which the run sends separately.
  const before = earlier.slice(0, earlier.findLastIndex((msg) => msg.role === "user"));

  return before.flatMap((asked, i): TextMessage[] => {
    if (asked.role !== "user" || asked.steeredInto) return [];
    const reply = before[i + 1];
    const usable = reply !== undefined && usableReply(reply);
    if (asked.aside && !usable) return [];
    // Only an answer beside a run has a run going before it.
    const unfinished = reply?.status === "processing" && messages[end]?.aside ? RUNNING_REPLY : UNFINISHED_REPLY;
    const steers = reply ? before.filter(({ steeredInto }) => steeredInto === reply._id) : [];
    return [
      { type: "text", role: "user", content: [asked, ...steers].map(({ content }) => content.trim() || "(images only)").join("\n\n") },
      { type: "text", role: "assistant", content: usable ? reply.content : unfinished },
    ];
  });
}
