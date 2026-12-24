/** Seconds from a `Retry-After` header, or undefined when it is missing or not a wait. */
const retryAfterSeconds = (retryAfter: string | null) => {
  if (!retryAfter) return;
  const seconds = Number(retryAfter);
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  return Math.ceil(seconds);
};

const bodyError = (body: unknown) => {
  if (!body || typeof body !== "object") return;
  const error = (body as { error?: unknown }).error;
  return typeof error === "string" && error.trim() ? error : undefined;
};

/**
 * What to tell the user after a GitHub route fails. 429 always names a wait:
 * the `Retry-After` header when it is there, otherwise the body's text, otherwise
 * a minute. Other statuses use the body's `error`, or `fallback` when the body
 * is missing or not JSON.
 */
export const githubReplyMessage = ({
  status,
  body,
  retryAfter,
  fallback,
}: {
  status: number;
  body: unknown;
  retryAfter: string | null;
  fallback: string;
}) => {
  if (status === 429) {
    const seconds = retryAfterSeconds(retryAfter);
    if (seconds !== undefined) {
      return `Too many requests. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
    }
    return bodyError(body) ?? "Too many requests. Try again in a minute.";
  }
  return bodyError(body) ?? fallback;
};
