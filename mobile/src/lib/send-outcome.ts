/** The web's UNKNOWN_OUTCOME text (send-failure.ts there needs ky, which the phone doesn't have). */
export const MAYBE_SENT = "We didn't hear back, so this may already be sent. Check the chat before you send it again.";

/**
 * What an answer from POST /api/messages means, by the web's rules; undefined when none came back.
 * `saved`: the message is in the chat even though there is an error to show.
 */
export const sendOutcome = (
  response: { ok: boolean; status: number; data: { error?: string; code?: string } } | undefined,
): { saved: boolean; error?: string } => {
  if (!response || response.status === 504) return { saved: false, error: MAYBE_SENT };
  if (response.ok) return { saved: true };
  return { saved: response.data.code === "dispatch_failed", error: response.data.error ?? "Message failed to send" };
};
