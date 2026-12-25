/** Showcase comments. Shared with Convex, so it stays free of path aliases. */

export const MAX_COMMENT_LENGTH = 1000;

/**
 * A stranger's words for the owner's prompt box: every line quoted, so the
 * agent and the owner both see which part isn't the owner's.
 */
export const commentAsPrompt = (body: string) =>
  `A visitor of my showcase page wrote:\n${body.split(/\r\n|[\n\r\u2028\u2029]/).map((line) => `> ${line}`).join("\n")}\n`;

/** The line to fill in comes first, so a long comment never hides it. */
export const commentAsReport = ({ id, author, title, body }: { id: string; author: string; title: string; body: string }) =>
  `What is wrong with it: \n\nShowcase comment by ${author} on "${title}":\n${body}\n\nComment ID: ${id}`;
