/**
 * What OpenAI's refusals mean for a call on a ChatGPT plan. Pure, for the relay (Convex)
 * and the Next server. Only a short code ever leaves the code that read OpenAI's answer:
 * its own messages can quote the request.
 */

export const LIMIT_CODE = "subscription_sharing_usage_limit_exceeded";

/** Codes that a second try would not meet again, whatever their status says. */
const PASSING_CODES = [
  "subscription_sharing_usage_unavailable",
  "subscription_sharing_user_unavailable",
  "rate_limit_exceeded",
  "server_error",
];

/** Codes a second call would meet again, for an error that comes without a status. */
const LASTING_CODES = /^subscription_sharing_|^chatpass_|^invalid_|context_length|unsupported|not_found|insufficient_quota/;

const PASSING_STATUSES = [408, 409, 425, 429];

/** A short name for a refused or failed call, and whether another try would fail the same way. */
export function chatGptFailure(error: unknown, status?: number): { code: string; final: boolean } {
  const { code } = (error ?? {}) as { code?: unknown };
  // Only what looks like a code: never a sentence of OpenAI's.
  const named = typeof code === "string" && /^[a-z0-9_]{1,80}$/.test(code) ? code : undefined;
  if (named === LIMIT_CODE) return { code: named, final: true };
  const final = !(named && PASSING_CODES.includes(named)) && (
    (named !== undefined && LASTING_CODES.test(named)) ||
    (status !== undefined && status >= 400 && status < 500 && !PASSING_STATUSES.includes(status))
  );
  return { code: named ?? (status === undefined ? "provider_error" : String(status)), final };
}

export type PlanFailure = "limit" | "sign_in" | "not_eligible" | "unsupported" | "unavailable";

/** The kind of failure behind a code, for what the user is told. */
export function planFailure(code: string): PlanFailure {
  if (code === LIMIT_CODE) return "limit";
  if (code === "401" || code === "subscription_sharing_invalid_user") return "sign_in";
  if (code === "403" || code === "subscription_sharing_user_not_eligible" || code.startsWith("chatpass_")) return "not_eligible";
  if (/unsupported|^invalid_|context_length|not_found|^40[04]$/.test(code)) return "unsupported";
  return "unavailable";
}

/** One sentence or two for the user. How to act on it comes with the place it is shown. */
export const PLAN_FAILURE_TEXTS: Record<PlanFailure, string> = {
  limit: "You've reached a usage limit of your ChatGPT plan. You can manage it in ChatGPT's usage settings, or pick another model.",
  sign_in: "Your ChatGPT sign-in has ended.",
  not_eligible: "OpenAI doesn't allow this ChatGPT account or workspace to use its plan here.",
  unsupported: "ChatGPT couldn't take this request. Pick another model, or start a new chat if this one is long.",
  unavailable: "ChatGPT didn't finish its answer. Try again in a few minutes.",
};
