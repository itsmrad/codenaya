/** What the browser, our server and Convex share about agent machines (ADR 0026). Pure. */

/** Kept per user, awake or paused. The user deletes one to make room: we never end a sign-in for that. */
export const MAX_AGENT_MACHINES = 3;
/** Deleted after this long without use. */
export const AGENT_MACHINE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** Longer than any start. Until then a row without a sandbox may still get one, afterwards its start failed. */
export const MACHINE_START_MS = 10 * 60 * 1000;

/**
 * What a machine's terminal can run. "login" is Claude Code's own `claude auth login`; "other" is
 * Claude Code itself, whose login screen has every other method. We may not leave any out.
 */
export const MACHINE_COMMANDS = ["login", "other"] as const;
export type MachineCommand = (typeof MACHINE_COMMANDS)[number];

/** How the machine closes a terminal's connection. Any refusal: a wrong, used or expired ticket, or another site's. The browser isn't told which. */
export const CLOSE_REFUSED = 4401;
/** The program in the terminal ended. */
export const CLOSE_ENDED = 4000;
/** Another tab took the terminal over. */
export const CLOSE_REPLACED = 4001;
