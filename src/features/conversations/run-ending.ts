import type { Infer } from "convex/values";

import type { Doc } from "../../../convex/_generated/dataModel";
import type { messageEndingValidator } from "../../../convex/schema";
import { ACCOUNT_DELETED_MESSAGE, PLATFORM_UNAVAILABLE_MESSAGE, isCreditRefusal } from "../billing/credits";
import {
  AI_UNAVAILABLE,
  BUILD_FAILED_NOTE,
  BUILD_UNVERIFIED_NOTE,
  KEY_FAILURE_SUFFIX,
  OLD_BUILD_FAILED_NOTES,
  OLD_BUILD_UNVERIFIED_NOTE,
  OUT_OF_CREDITS_REPLY,
  RUN_IMAGES_REFUSED_MESSAGE,
  endsNotBuilt,
  isFailedRunReply,
} from "./failed-run-reply";

/** Why a run ended, stored as the reply's `ending`. Pure, so the server and the chat read it alike. */
export type RunEnding = Infer<typeof messageEndingValidator>;

/**
 * The ending of a refused run, from its reason (alone, or as the stored reply).
 * The reason is all there is: the run keeps it as text in a step, and one code
 * stands for both a hold and missing credits.
 */
export const refusalEnding = (reason: string): RunEnding => {
  // Before the key: both end with the same sentence.
  if (reason === RUN_IMAGES_REFUSED_MESSAGE) return "refused";
  // The platform's key: the user's own is the way on.
  if (reason.endsWith(KEY_FAILURE_SUFFIX) || reason.startsWith(AI_UNAVAILABLE)) return "key";
  if (reason.startsWith(PLATFORM_UNAVAILABLE_MESSAGE) || reason.startsWith(ACCOUNT_DELETED_MESSAGE)) return "account";
  if (isCreditRefusal(reason)) return "credits";
  // Every refusal of a model says this, but the one of a bot's model that is gone.
  if (reason.includes("Pick another model") || reason.startsWith("The model of this run ")) return "refused";
  return "error";
};

/**
 * The ending a finished reply's text tells, for replies from before `ending` was
 * stored. The text doesn't say that a run reached its step limit or was cut off.
 */
export const endingOfReply = (content: string): RunEnding | undefined => {
  if (isFailedRunReply(content)) return refusalEnding(content);
  // A note about the build may follow it.
  if (content.includes(OUT_OF_CREDITS_REPLY)) return "credits";
  if ([BUILD_FAILED_NOTE, ...OLD_BUILD_FAILED_NOTES].some((note) => content.endsWith(note))) return "build_failed";
  if (content.endsWith(BUILD_UNVERIFIED_NOTE) || content.endsWith(OLD_BUILD_UNVERIFIED_NOTE) || endsNotBuilt(content)) return "build_unverified";
  return undefined;
};

/**
 * Why an assistant message's run ended, or undefined when it simply finished,
 * still runs, was stopped (its status says so) or went in circles (`stuck`).
 */
export const endingOf = ({ status, content, stuck, ending }: Pick<Doc<"messages">, "status" | "content" | "stuck" | "ending">) =>
  ending ?? (status === "processing" || status === "cancelled" || stuck ? undefined : endingOfReply(content));
