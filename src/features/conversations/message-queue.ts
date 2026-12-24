import { splitSlashSkills } from "../skills/parse-slash";

/**
 * Messages sent during a run, waiting for it to end (ADR 0020). Shared by
 * Convex and the client, so it stays free of path aliases.
 */

/** What a message sent during a run does: start after it, or go into its work. */
export const DELIVERIES = ["after", "steer"] as const;
export type Delivery = (typeof DELIVERIES)[number];

/** Most messages that wait in one conversation. */
export const MAX_QUEUED_MESSAGES = 10;

export const QUEUE_FULL_ERROR =
  `${MAX_QUEUED_MESSAGES} messages are already waiting. Remove or combine some, or wait until the run ends.`;

/** Several waiting texts as one message. Only leading `/skill` names count, so they move to the front. */
export const combineTexts = (texts: string[]) => {
  const parts = texts.map(splitSlashSkills);
  const skills = [...new Set(parts.flatMap(({ names }) => names))].map((name) => `/${name} `).join("");
  return skills + parts.map(({ rest }) => rest.trim()).filter(Boolean).join("\n\n");
};
