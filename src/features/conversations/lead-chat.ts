/** A lead chat plans work and starts other chats for its parts. Shared by Convex and the client. */

/** Most chats one lead chat may start in all. Its owner sets a number up to this. */
export const MAX_LEAD_CHATS = 10;

export const DEFAULT_LEAD_CHATS = 3;
/** A Free month. The user sets their own. */
export const DEFAULT_LEAD_CREDITS = 20;

/** What the user allows a lead chat: how many chats, and the credits these may use together. */
export const areLeadLimits = ({ maxChats, maxCredits }: { maxChats: number; maxCredits: number }) =>
  Number.isSafeInteger(maxChats) && maxChats >= 1 && maxChats <= MAX_LEAD_CHATS &&
  Number.isSafeInteger(maxCredits) && maxCredits >= 1;

export const LEAD_CREDITS_REFUSAL =
  "The lead chat that started this has no credits left for it, so nothing was done. To run it anyway, send the request again yourself.";
export const LEAD_LIMIT_REPLY = "This run stopped because the chats of its lead reached the credit limit you set for them.";
export const LEAD_LIMIT_NOTE = `${LEAD_LIMIT_REPLY} Summarize the work completed and anything left unfinished. Do not call tools.`;

/** How much of a chat's latest reply its lead reads. */
export const MAX_LEAD_REPLY_CHARS = 1_000;

/** Longest name of a chat a lead starts. */
export const MAX_LEAD_TITLE = 80;

export const LEAD_CHAT_STATES = {
  waiting: "Waiting",
  paused: "Paused",
  working: "Working",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
} as const;
export type LeadChatState = keyof typeof LEAD_CHAT_STATES;

/** What a lead chat used of what its owner allowed, above its messages. */
export const leadUsageLine = ({ started, maxChats, creditsUsed, maxCredits }: {
  started: number;
  maxChats: number;
  creditsUsed: number;
  maxCredits: number;
}) =>
  `Lead chat: ${started} of ${maxChats} ${maxChats === 1 ? "chat" : "chats"} started, ${creditsUsed.toLocaleString("en-US")} of ${maxCredits.toLocaleString("en-US")} ${maxCredits === 1 ? "credit" : "credits"} used`;
