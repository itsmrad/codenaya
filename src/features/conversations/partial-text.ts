import { CODE_BLOCK, MODEL_TOKEN_START, TOOL_MARKUP_START, sanitizeAgentText, stripMarkup } from "./agent-steps";
import { splitSuggestions } from "./suggestions";

const SUGGESTIONS = /<suggestions>/i;
// The lookbehind keeps a long run of backticks from being tried at every one.
const ENDS_IN_FENCE = /(?<!`)`{3,}[^`\n]*\n$/;
const MARKUP_START = /[<`[(]/;
// A word may still become a document id, also joined to the text before a tag
// that closes right in front of it. Half an emoji is not text.
const UNFINISHED_WORD = /(?:[\ud800-\udbff]|>|>?(?<!\w)\w+)$/;
// A list item that holds only an action tag is dropped, mark included.
const LIST_MARK_ONLY = /^\s*(?:[-*•]|\d+[.)])?\s*$/;
// The end of the prose, when more text could make it something the cleaner
// removes: the words before an id, or open markup with the word it touches.
const UNFINISHED_PROSE = new RegExp(
  String.raw`(?:\swith(?: ID)?\s*["'\x60]?|\(?\bid:\s*["'\x60]?)?(?:\(?(?<!\w)\w*(?:${MODEL_TOKEN_START}\|?|${TOOL_MARKUP_START}))?$`,
  "i",
);

/** The start of a line still being written that later text cannot change. */
const settledStart = (line: string) => {
  const start = line.split(MARKUP_START, 1)[0].replace(UNFINISHED_WORD, "");
  return LIST_MARK_ONLY.test(start) ? "" : start;
};

/**
 * What can be shown of a reply that is still being written, given all its text
 * so far: always a start of what the chat shows once the reply is finished, so
 * no half-written tag, token or id appears.
 *
 * Whole lines only. With `idle`, for when the model pauses, also the settled
 * start of the last line; a later call without it can then return less, so the
 * caller keeps the longer text.
 */
export const partialReplyText = (
  text: string,
  { idle = false, pathOf }: { idle?: boolean; pathOf?: (fileId: string) => string | undefined } = {},
) => {
  const visible = text.split(SUGGESTIONS, 1)[0];
  const startOf = (from: number) => (idle ? settledStart(visible.slice(from)) : "");
  let lines = visible.slice(0, visible.lastIndexOf("\n") + 1);
  let start = startOf(lines.length);
  // The line after a fence decides whether it wraps a suggestions block.
  if (!start && ENDS_IN_FENCE.test(lines)) {
    lines = lines.slice(0, lines.slice(0, -1).lastIndexOf("\n") + 1);
    start = startOf(lines.length);
  }
  const parts = splitSuggestions(lines + start).content.split(CODE_BLOCK);
  // The last part is prose: empty when the text ends inside a code block.
  parts.push(stripMarkup(parts.pop() ?? "").replace(UNFINISHED_PROSE, ""));
  return sanitizeAgentText(parts.join(""), pathOf);
};
