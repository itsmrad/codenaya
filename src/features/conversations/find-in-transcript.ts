/** More than anyone steps through; a single letter in a long chat would mark tens of thousands. */
export const MAX_MATCHES = 1000;

/** Text on both sides of one of these doesn't read as one run. */
const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, div, code > span";
/** In the page, but not text a reader sees as part of a message. */
const SKIPPED = "button, [hidden], .sr-only, [aria-hidden=true]";
/** Between two blocks: in no query, and not white space. */
const BREAK = "\0";

/**
 * Where `query` stands in the messages' text under `root`, from the top. Upper
 * and lower case are the same, and so is any white space. A match may run
 * across bold text and code, but not from one paragraph into the next.
 */
export const findInTranscript = (root: ParentNode, query: string): Range[] => {
  const words = query.trim();
  if (!words) return [];
  // The case-insensitive match keeps the text's length, which lower-casing it may not.
  const pattern = new RegExp(words.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&").replace(/\s+/g, "\\s+"), "giu");
  const matches: Range[] = [];

  for (const message of root.querySelectorAll("[data-message-text]")) {
    const parts: { node: Text; start: number }[] = [];
    let text = "";
    let block: Element | null = null;
    const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const parent = node.parentElement!;
      if (parent.closest(SKIPPED)) continue;
      const nodeBlock = parent.closest(BLOCK);
      if (parts.length && nodeBlock !== block) text += BREAK;
      block = nodeBlock;
      parts.push({ node, start: text.length });
      text += node.data;
    }
    for (const { 0: found, index } of text.matchAll(pattern)) {
      const range = document.createRange();
      const last = index + found.length - 1;
      const from = parts.findLast(({ start }) => start <= index)!;
      const to = parts.findLast(({ start }) => start <= last)!;
      range.setStart(from.node, index - from.start);
      range.setEnd(to.node, last - to.start + 1);
      matches.push(range);
      if (matches.length === MAX_MATCHES) return matches;
    }
  }
  return matches;
};
