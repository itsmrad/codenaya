/** Showcase comments. Shared with Convex, so it stays free of path aliases. */

export const MAX_COMMENT_LENGTH = 1000;

/**
 * A stranger's words for the owner's prompt box: every line quoted, so the
 * agent and the owner both see which part isn't the owner's.
 */
export const commentAsPrompt = (body: string) =>
  `A visitor of my showcase page wrote:\n${body.split(/\r\n|[\n\r\u2028\u2029]/).map((line) => `> ${line}`).join("\n")}\n`;

export const commentAsReport = ({ id, author, title, body }: { id: string; author: string; title: string; body: string }) =>
  `Showcase comment by ${author} on "${title}" (${id}):\n${body}\n\nWhat is wrong with it: `;
