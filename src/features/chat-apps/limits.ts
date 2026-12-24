/** Limits of requests from Slack. Pure: Convex enforces what the settings show. */

/** Requests per UTC day a person can allow from Slack. */
export const DAILY_LIMITS = [1, 5, 10, 25] as const;
export const DEFAULT_DAILY_LIMIT = 5;

/** How long a connect code works. */
export const CODE_TTL_MS = 10 * 60_000;

/** How long Slack takes answers to a command. After that they are only in Codenaya. */
export const REPLY_WINDOW_MS = 30 * 60_000;
