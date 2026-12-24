/**
 * Running an earlier request again, edited or with another model: the new
 * request takes the place of the old one and of everything after it. Shared by
 * Convex and the client, so it stays free of path aliases.
 */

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
