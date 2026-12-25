import type { EditorState } from "@codemirror/state";

import { toLf } from "./line-endings";

/** Comments on lines of code, collected and sent to the chat as one request. */

export const MAX_LINE_COMMENTS = 50;
export const MAX_LINE_COMMENT_LENGTH = 1_000;
export const MAX_QUOTE_LENGTH = 8_000;

export interface LineRange {
  startLine: number;
  endLine: number;
}

export interface LineComment extends LineRange {
  id: string;
  projectId: string;
  path: string;
  /** The lines as they were when the comment was written, with LF endings. */
  quote: string;
  text: string;
}

/** The lines the selection covers; one that ends at the start of a line leaves that line out. */
export const selectedLines = ({ doc, selection }: EditorState): LineRange => {
  const { from, to } = selection.main;
  const startLine = doc.lineAt(from).number;
  const last = doc.lineAt(to);
  return { startLine, endLine: to > from && to === last.from ? last.number - 1 : last.number };
};

export const quoteLines = (content: string, { startLine, endLine }: LineRange) =>
  toLf(content).split("\n").slice(startLine - 1, endLine).join("\n");

/**
 * Where the commented lines are in `content` now: at their old place, or at the
 * one other place that has them. Null when they changed.
 */
export const locateComment = (
  { quote, startLine, endLine }: Pick<LineComment, "quote" | "startLine" | "endLine">,
  content: string,
): LineRange | null => {
  if (quoteLines(content, { startLine, endLine }) === quote) return { startLine, endLine };
  // Blank lines are everywhere, so finding them again says nothing.
  if (!quote.trim()) return null;
  const text = `\n${toLf(content)}\n`;
  const at = text.indexOf(`\n${quote}\n`);
  if (at === -1 || text.indexOf(`\n${quote}\n`, at + 1) !== -1) return null;
  const movedTo = text.slice(0, at + 1).split("\n").length - 1;
  return { startLine: movedTo, endLine: movedTo + endLine - startLine };
};

/** Where the lines are now. "unknown": the file could not be read. */
export type CommentState = "loading" | "unknown" | "gone" | "changed" | LineRange;

export const linesLabel = ({ startLine, endLine }: LineRange) =>
  startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`;

/** A fence longer than any run of backticks in the code. */
const fenceFor = (code: string) =>
  "`".repeat(Math.max(3, ...(code.match(/`+/g) ?? []).map((run) => run.length + 1)));

/** The one chat request for all comments, in the form the chat uses for code selections. */
export const commentsMessage = (comments: { comment: LineComment; state: CommentState }[]) => {
  const parts = comments.map(({ comment, state }, index) => {
    const now = typeof state === "string" ? comment : state;
    const stale =
      state === "changed"
        ? "These lines have changed since I wrote this. The code shows them as they were.\n"
        : state === "gone"
          ? "This file is no longer there. The code shows the lines as they were.\n"
          : "";
    const fence = fenceFor(comment.quote);
    return `Comment ${index + 1}\nFile: ${comment.path} (Lines ${now.startLine}-${now.endLine})\n${fence}\n${comment.quote}\n${fence}\n${stale}${comment.text}`;
  });
  const intro =
    comments.length === 1
      ? "I left a comment on the code. Please work through it."
      : `I left ${comments.length} comments on the code. Please work through all of them.`;
  return [intro, ...parts].join("\n\n");
};
