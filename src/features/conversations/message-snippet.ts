const SNIPPET_LENGTH = 140;
/** What stays in front of the found word, so it reads in context. */
const SNIPPET_LEAD = 40;

/** One line of `content` around the first of the searched words, for a search result. From the start when none is in it literally. */
export const messageSnippet = (content: string, search: string) => {
  const line = content.replace(/\s+/g, " ").trim();
  const lower = line.toLowerCase();
  const found = search.toLowerCase().split(/\s+/).filter(Boolean)
    .map((word) => lower.indexOf(word))
    .filter((index) => index >= 0);
  const at = found.length ? Math.min(...found) : 0;
  const from = at <= SNIPPET_LEAD ? 0 : line.lastIndexOf(" ", at - SNIPPET_LEAD) + 1 || at - SNIPPET_LEAD;
  // A word longer than the lead must not push the found one out.
  const start = at - from > SNIPPET_LENGTH / 2 ? at - SNIPPET_LEAD : from;
  const end = start + SNIPPET_LENGTH;
  return `${start > 0 ? "…" : ""}${line.slice(start, end).trim()}${end < line.length ? "…" : ""}`;
};
