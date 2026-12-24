import { hasPendingIntent, savePendingIntent, takePendingIntent } from "@/lib/pending-intent";
import { visibleText } from "@/lib/visible-text";

/** Short enough for every browser and server to carry in an address, and to read before pressing Start. */
export const MAX_LINKED_PROMPT_LENGTH = 4000;

export type LinkedPrompt = { prompt: string } | { tooLong: true };

/** The request in a `/?prompt=` link, as plain text. Null without one. */
export const parseLinkedPrompt = (search: string): LinkedPrompt | null => {
  const prompt = visibleText(new URLSearchParams(search).get("prompt") ?? "");
  if (!prompt) return null;
  return prompt.length > MAX_LINKED_PROMPT_LENGTH ? { tooLong: true } : { prompt };
};

/**
 * A linked request opened while signed out, kept across sign-in to fill the
 * dashboard's box. Never saved as a pending prompt (pending-prompt.ts): the
 * dashboard creates a project from that one by itself.
 */
export const savePendingLinkedPrompt = (prompt: string) => savePendingIntent({ kind: "prompt-link", prompt });

export const hasPendingLinkedPrompt = () => hasPendingIntent("prompt-link");

/** Returns the saved request at most once: reading it also clears it. */
export const takePendingLinkedPrompt = (): string | null => {
  const prompt = takePendingIntent("prompt-link")?.prompt;
  return typeof prompt === "string" ? prompt : null;
};
