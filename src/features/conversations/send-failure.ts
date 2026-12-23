import { isHTTPError } from "ky";

import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";

import { isSendRefusal } from "./send-refusal";

export interface SendFailure {
  /**
   * "failed": saved, and its reply is marked failed with a retry action. "blocked": nothing was saved.
   * "unknown": no answer came back, and the server may have saved it and started the run.
   */
  result: "failed" | "blocked" | "unknown";
  message: string;
  /** Rate limited: when the next send is allowed. */
  retryAt?: number;
  /** The message held a credential, which belongs in Integrations. */
  credential?: true;
}

export const CREDENTIAL_FAILURE: SendFailure = {
  result: "blocked",
  message:
    "Credentials cannot be sent in chat. Add this MCP connection through Integrations instead.",
  credential: true,
};

export const OFFLINE_FAILURE: SendFailure = {
  result: "blocked",
  message: "You're offline, so this wasn't sent. Send it again once you're connected.",
};

/** How long a send waits: just over the 60 s `maxDuration` of POST /api/messages. */
export const SEND_TIMEOUT_MS = 70_000;

// Sending again would repeat the message and stop the run it started, so the user looks first.
export const UNKNOWN_OUTCOME: SendFailure = {
  result: "unknown",
  message: "We didn't hear back, so this may already be sent. Check the chat before you send it again.",
};

const blocked = (message: string): SendFailure => ({ result: "blocked", message });

/** Why POST /api/messages failed, in words that say what to do next. */
export const sendFailure = async (error: unknown, now = Date.now()): Promise<SendFailure> => {
  // A timeout, a dropped connection, or a gateway that gave up on the server.
  if (!isHTTPError(error) || error.response.status === 504) return UNKNOWN_OUTCOME;
  const { status, headers } = error.response;
  const body = await error.response
    .json<{ code?: string; error?: string; details?: { message?: string[] } }>()
    .catch(() => null);
  if (body?.code === "credential_detected") return CREDENTIAL_FAILURE;
  if (isSendRefusal(body?.code) && body?.error) return blocked(body.error);
  if (body?.code === "dispatch_failed" && body.error) return { result: "failed", message: body.error };
  if (status === 429) {
    const seconds = Number(headers.get("Retry-After")) || 60;
    return {
      ...blocked("You've sent a lot of messages in a short time."),
      retryAt: now + seconds * 1000,
    };
  }
  if (status === 401) return blocked("You're signed out. Sign in again, then send this message.");
  if (status === 404) return blocked("This conversation no longer exists. Start a new one to send this.");
  if (status === 400 && body?.details?.message) {
    return blocked(
      `This message is too long. Keep it under ${MAX_PROMPT_LENGTH.toLocaleString("en-US")} characters, with any attached code.`,
    );
  }
  return blocked("Message failed to send. Something went wrong on our side, so try again in a moment.");
};
