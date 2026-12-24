/**
 * Running an earlier request again, edited or with another model: the new
 * request takes the place of the old one and of everything after it. Shared by
 * Convex and the client, so it stays free of path aliases.
 */
import type { Id } from "../../../convex/_generated/dataModel";
import { MAX_CHAT_IMAGES } from "./chat-images";
import { combineTexts } from "./message-queue";
import type { MessageMode } from "./plan-mode";
import { MAX_SELECTED_ELEMENTS, type SelectedElement } from "./selected-elements";

/** Most messages one rerun replaces, and their size together: both fit in one transaction with the restored files. */
export const MAX_REPLACED_MESSAGES = 40;
export const MAX_REPLACED_BYTES = 2 * 1024 * 1024;

/** Why a rerun changed nothing, by the state `messageQueue.send` answers with. */
export const RERUN_REFUSALS = {
  busy: {
    code: "rerun_busy",
    error: "The agent or an import is working in this project. Wait until it ends, or stop it, then run this again.",
  },
  changed: {
    code: "rerun_changed",
    error: "The chat or its checkpoints changed meanwhile, so nothing was replaced. Look at the chat, then try again.",
  },
  tooFar: {
    code: "rerun_too_far",
    error: "Too much happened after this request to replace it. Send it as a new message instead.",
  },
  tooLarge: {
    code: "rerun_too_large",
    error: "This project is too large to put its files back, so nothing was replaced. Send it as a new message instead.",
  },
} as const;

export const isRerunRefusal = (code: string | undefined) =>
  Object.values(RERUN_REFUSALS).some((refusal) => refusal.code === code);

interface RerunMessage {
  _id: string;
  _creationTime: number;
  role: "user" | "assistant";
  content: string;
  images?: Id<"_storage">[];
  elements?: SelectedElement[];
  mode?: MessageMode;
  steeredInto?: string;
  goalId?: string;
}

/**
 * What running `requestId` again sends, and what it replaces. What was added to
 * its run is part of the new request, because it goes from the chat too. Null
 * when the request is not in the chat, or too much for one message or rerun.
 */
export function rerunOf(
  messages: readonly RerunMessage[],
  requestId: string,
  checkpointIdOf: (replyId: string) => string | undefined,
) {
  const request = messages.find(({ _id, role, steeredInto }) => _id === requestId && role === "user" && !steeredInto);
  if (!request) return null;
  // By time: the chat lists what was added to a run before that run's reply.
  const rows = messages
    .filter(({ _creationTime }) => _creationTime >= request._creationTime)
    .sort((a, b) => a._creationTime - b._creationTime);
  const reply = rows.find(({ role }) => role === "assistant");
  const sent = [request, ...rows.filter(({ steeredInto }) => reply && steeredInto === reply._id)];
  const images = sent.flatMap((row) => row.images ?? []);
  const elements = sent.flatMap((row) => row.elements ?? []);
  if (rows.length > MAX_REPLACED_MESSAGES || images.length > MAX_CHAT_IMAGES || elements.length > MAX_SELECTED_ELEMENTS) return null;
  return {
    content: sent.length === 1 ? request.content : combineTexts(sent.map(({ content }) => content)),
    images,
    elements,
    mode: reply?.mode,
    replyId: reply?._id,
    /** It started a goal, which running it again does not. */
    startedGoal: reply?.goalId !== undefined &&
      !messages.some(({ goalId, _creationTime }) => goalId === reply.goalId && _creationTime < reply._creationTime),
    /** Requests after this one, which leave the chat with it. */
    later: rows.filter(({ role, steeredInto }) => role === "user" && !steeredInto).length - 1,
    replace: {
      messageId: requestId,
      checkpointId: (reply && checkpointIdOf(reply._id)) ?? null,
      lastSeenId: rows[rows.length - 1]._id,
    },
  };
}

export type Rerun = NonNullable<ReturnType<typeof rerunOf>>;
