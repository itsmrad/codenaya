import type { TextMessage } from "@inngest/agent-kit";

import type { OlderRequest } from "../../agent-memory";
import type { AgentStep, StuckRun } from "../../agent-steps";
import { AGENT_FAILURE_MESSAGE, isFailedRunReply } from "../../failed-run-reply";
import { progressNote, progressOfReply } from "../../run-progress";
import type { RunEnding } from "../../run-ending";

export { AGENT_FAILURE_MESSAGE };

/** Stored when a run finishes without an assistant text response. */
export const DEFAULT_REPLY_MESSAGE =
  "I processed your request. Let me know if you need anything else!";

/** Stands in for the reply of an earlier request that was stopped or failed. A record of what its run did may follow. */
export const UNFINISHED_REPLY = "(This request was stopped or failed before it finished; no reply was given.)";

/** Stands in for the reply that is being written, for the question asked beside its run (ADR 0024). */
export const RUNNING_REPLY = "(Work on this request is going on right now, in another run. It has no reply yet.)";

/** Opens the list of requests from before the turns a run reads whole. */
export const OLDER_REQUESTS_NOTE =
  "My older requests in this chat, oldest first, long ones cut short. Each is done, stopped or replaced by a later one: don't do them again. " +
  "They are here only so you remember what I decided. Where two disagree, the later one counts.";
export const OLDER_REQUESTS_REPLY = "Understood. I'll keep to those decisions and work only on what you ask next.";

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
  steps?: AgentStep[];
  stuck?: StuckRun;
  ending?: RunEnding;
}

const usableReply = ({ role, status, content }: StoredMessage) =>
  role === "assistant" &&
  (status ?? "completed") === "completed" &&
  content.trim() !== "" &&
  !isFailedRunReply(content);

const replyText = (reply?: StoredMessage) => {
  const progress = reply && progressOfReply(reply);
  const text = reply && usableReply(reply) ? reply.content : UNFINISHED_REPLY;
  return progress ? `${text}\n\n${progressNote(progress)}` : text;
};

/**
 * The conversation before the request this run answers, as chat messages,
 * oldest first: each user message with the reply it got, and with what was
 * added while that reply was written. A reply that was
 * cancelled, failed, or is still running becomes UNFINISHED_REPLY: the request
 * is kept (a "continue" after a stopped first build needs it), but the model
 * never reads failure text as its own answer. What a run that ended early got
 * done follows its reply. A question asked beside a run is left out without its
 * answer: it is no work to go on with. Attached images are not resent.
 * `older` requests come first, as one turn that says they are over.
 */
export function priorTurns(
  messages: readonly StoredMessage[],
  currentMessageId: string,
  older: readonly OlderRequest[] = [],
): TextMessage[] {
  const end = messages.findIndex((msg) => msg._id === currentMessageId);
  const earlier = end === -1 ? messages : messages.slice(0, end);
  // The last user message is the request itself, which the run sends separately.
  const before = earlier.slice(0, earlier.findLastIndex((msg) => msg.role === "user"));

  const memory: TextMessage[] = older.length === 0 ? [] : [
    {
      type: "text",
      role: "user",
      content: `${OLDER_REQUESTS_NOTE}\n\n${older.map(({ content, added }) => `- ${added ? "(added while you worked) " : ""}${content}`).join("\n")}`,
    },
    { type: "text", role: "assistant", content: OLDER_REQUESTS_REPLY },
  ];
  return [...memory, ...before.flatMap((asked, i): TextMessage[] => {
    if (asked.role !== "user" || asked.steeredInto) return [];
    const reply = before[i + 1];
    if (asked.aside && !(reply && usableReply(reply))) return [];
    // Only an answer beside a run has a run going before it.
    const running = reply?.status === "processing" && messages[end]?.aside;
    const steers = reply ? before.filter(({ steeredInto }) => steeredInto === reply._id) : [];
    return [
      { type: "text", role: "user", content: [asked, ...steers].map(({ content }) => content.trim() || "(images only)").join("\n\n") },
      { type: "text", role: "assistant", content: running ? RUNNING_REPLY : replyText(reply) },
    ];
  })];
}
