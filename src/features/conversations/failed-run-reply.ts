import { PROMO_REFUSAL_MESSAGES } from "../promotions/github-promo";

import { LOST_RUN_MESSAGE } from "./agent-steps";

/**
 * The replies a run stores when it failed. Pure, so the chat can tell a failed
 * run too (#257); the server modules that write them re-export their own.
 */

/** The reply `processMessage` stores when a run fails. */
export const AGENT_FAILURE_MESSAGE =
  "My apologies, I encountered an error while processing your request. Let me know if you need anything else!";

/** The reply of a run whose model sent nothing back, twice in a row. */
export const NO_ANSWER_MESSAGE =
  "The model gave no answer twice in a row, so I stopped. Files changed before that are kept. Try again, or pick another model.";

/** Starts every reply about the platform's own key, the ones stored before this text changed too. */
export const AI_UNAVAILABLE = "Codenaya AI isn't available right now.";

const USE_OWN_KEY = "Try again later, or add your own key in Settings → AI providers.";

/** Sent to the user when the platform has no key, or its provider refuses it. The reason is logged, not sent. */
export const AI_NOT_CONFIGURED_MESSAGE = `${AI_UNAVAILABLE} It's not because of your prompt. ${USE_OWN_KEY}`;

/** The same for a run that ended before its model answered once. */
export const AI_UNAVAILABLE_UNCHANGED_MESSAGE =
  `${AI_UNAVAILABLE} It's not because of your prompt, and nothing was changed. ${USE_OWN_KEY}`;

/** Written in place of the reply when the agent could not be started. */
export const DISPATCH_FAILED_MESSAGE =
  "I couldn't start working on this because the agent service is unreachable. Please try again in a moment.";

/** Ends every key-failure reply, so history can leave those turns out. */
export const KEY_FAILURE_SUFFIX = "Your request was not sent to Codenaya's models.";

/**
 * A run whose message has images, when the catalog changed after the send:
 * the model picked for it was removed or hidden (so another one would run) or
 * lost vision. The run never sends the images (#322).
 */
export const RUN_IMAGES_REFUSED_MESSAGE =
  "The model picked for this chat can't take images anymore. Pick a model that can read images and send again. " +
  KEY_FAILURE_SUFFIX;

/** Added to the reply of a run that used up its owner's credits. */
export const OUT_OF_CREDITS_REPLY = "This run stopped because you ran out of credits. Add your own key in Settings → AI providers, or wait for your credits to reset.";

// Added to the reply of a run whose changes did not end on a verified build.
export const BUILD_FAILED_NOTE =
  "**App check:** There are still mistakes in the app after the tries I had to fix them, so it may not work yet. Ask me to fix them and I'll try again.";
export const BUILD_UNVERIFIED_NOTE =
  "**App check:** The app was not fully checked after the last changes, so it may not work yet. Ask me to check it.";
// Another check would not build it either (no build sandbox, or a framework checkBuild does not build).
export const BUILD_NOT_BUILT_NOTE =
  "**App check:** I read through the code and found no mistakes, but I couldn't put the app together here to see if it works. Try it in the preview before you rely on it.";

/** The same notes in the words of earlier replies, which stay stored. */
export const OLD_BUILD_FAILED_NOTES = [
  "**Build check:** The check still finds errors after the fix attempts this run allows, so the preview may not work yet. Ask me to fix them to try again.",
  "**Build check:** The build still has errors after the fix attempts this run allows, so the preview may not work yet. Ask me to fix the build errors to try again.",
];
export const OLD_BUILD_UNVERIFIED_NOTE =
  "**Build check:** The build was not verified after the last changes, so the preview may not work yet. Ask me to check the build to verify it.";
export const OLD_BUILD_NOT_BUILT_NOTE =
  "**Build check:** Static checks passed, but the app could not be built here, so it has not been verified. Check the preview before relying on it.";

/** Nobody can build this app here, so asking for another check would not help. */
export const endsNotBuilt = (content: string) => content.endsWith(BUILD_NOT_BUILT_NOTE) || content.endsWith(OLD_BUILD_NOT_BUILT_NOTE);

/** Ends the reply of a run that was refused, whatever the reason before it says. */
export const RUN_REFUSED_SUFFIX = "The run ended before it finished.";

/** A reply that says the run failed rather than answering. */
export const isFailedRunReply = (content: string) =>
  content === AGENT_FAILURE_MESSAGE ||
  content === NO_ANSWER_MESSAGE ||
  content === LOST_RUN_MESSAGE ||
  content.startsWith(AI_UNAVAILABLE) ||
  Object.values(PROMO_REFUSAL_MESSAGES).includes(content) ||
  content === DISPATCH_FAILED_MESSAGE ||
  content.endsWith(KEY_FAILURE_SUFFIX) ||
  content.endsWith(RUN_REFUSED_SUFFIX);

/** The reply to store for a refused run, so it reads as one. */
export const refusedRunReply = (reason: string) =>
  isFailedRunReply(reason) ? reason : `${reason.replace(/[^.!?]$/, "$&.")} ${RUN_REFUSED_SUFFIX}`;
