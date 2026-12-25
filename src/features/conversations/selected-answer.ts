/** An answer's text, also the words between the steps of a run. */
const ANSWER = ".chat-prose";
/** Each starts a line of its own; a line of code is a `span` in its `code`. */
const LINE = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, div, code > span";
/** On the page, but no part of what the agent wrote. */
const SKIPPED = "button, .sr-only, [aria-hidden=true], [data-streamdown=code-block-header]";

const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);

/**
 * The part of an answer that is selected, as plain text; null when the
 * selection doesn't begin in an answer inside `root`, or holds no text there.
 * One that runs on past that answer ends with it: a triple click often reaches
 * into what comes next.
 */
export const selectedAnswerText = (root: Element, selection: Selection | null): string | null => {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const answer = elementOf(range.startContainer)?.closest(ANSWER);
  if (!answer || !root.contains(answer)) return null;

  let text = "";
  let line: Element | null = null;
  let cell: Element | null = null;
  const walker = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement!;
    if (!range.intersectsNode(node) || parent.closest(SKIPPED)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    const part = node.data.slice(from, to);
    // Outside code the browser shows any white space as one space.
    const shown = parent.closest("pre") ? part : part.replace(/\s+/g, " ");
    if (!shown) continue;
    const nodeLine = parent.closest(LINE);
    const nodeCell = parent.closest("td, th");
    if (text && nodeLine !== line && !text.endsWith("\n")) text += "\n";
    else if (text && nodeCell !== cell) text += " ";
    line = nodeLine;
    cell = nodeCell;
    text += shown;
  }
  // White space between two blocks is no line, and code keeps its indent.
  return text.replace(/[^\S\n]+$/gm, "").replace(/\n{2,}/g, "\n").replace(/^\n+|\s+$/g, "") || null;
};
