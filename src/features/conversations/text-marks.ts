export interface TextMark {
  text: string;
  /** Undefined for plain text. */
  kind?: "code" | "bold" | "list";
}

/** Beyond this, a message is mostly pasted text, and marking it would slow down typing. */
export const MAX_MARKED_LENGTH = 20_000;

// A code block (one not closed yet runs to the end), code in a line, bold, and the bullet or number of a list line.
const MARKS =
  /(?<code>^```[\s\S]*?(?:```|(?![\s\S]))|`[^`\n]+`)|(?<bold>\*\*(?=[^\s*])[^*\n]*[^\s*]\*\*)|(?<list>^[ \t]*(?:[-*+]|\d{1,3}[.)])(?=[ \t]))/gm;

/**
 * Cuts a message into plain and marked pieces, for the layer behind the chat
 * box. Joined, they are always exactly the message. Null when nothing is marked.
 */
export const textMarks = (text: string): TextMark[] | null => {
  if (text.length > MAX_MARKED_LENGTH) return null;
  const pieces: TextMark[] = [];
  let end = 0;
  for (const match of text.matchAll(MARKS)) {
    if (match.index > end) pieces.push({ text: text.slice(end, match.index) });
    const { code, bold } = match.groups!;
    pieces.push({ text: match[0], kind: code !== undefined ? "code" : bold !== undefined ? "bold" : "list" });
    end = match.index + match[0].length;
  }
  if (!pieces.length) return null;
  if (end < text.length) pieces.push({ text: text.slice(end) });
  return pieces;
};
