/** A lead chat plans work and starts other chats for its parts. Shared by Convex and the client. */

/** Most chats one lead chat may start in all. Its owner sets a number up to this. */
export const MAX_LEAD_CHATS = 10;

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
