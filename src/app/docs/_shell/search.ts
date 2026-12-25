import type { DocsSearchEntry } from "./content";

export type DocsSearchResult = DocsSearchEntry & { snippet: string };

const SNIPPET_CHARS = 110;

const snippetAround = (text: string, word: string) => {
  const at = Math.max(0, text.toLowerCase().indexOf(word));
  const start = at < 40 ? 0 : text.indexOf(" ", at - 40) + 1;
  const cut = text.slice(start, start + SNIPPET_CHARS);
  return `${start > 0 ? "…" : ""}${cut}${start + SNIPPET_CHARS < text.length ? "…" : ""}`;
};

/** Sections that hold every word of the query. A match in a title or heading comes before one in the text. */
export const searchDocs = (entries: DocsSearchEntry[], query: string, limit = 12): DocsSearchResult[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return entries
    .flatMap((entry) => {
      const page = entry.page.toLowerCase();
      const heading = entry.heading?.toLowerCase() ?? "";
      const text = entry.text.toLowerCase();
      let score = 0;
      for (const word of words) {
        // A page's own opening stands for the page, so its title counts most there.
        if (page.includes(word)) score += entry.heading ? 2 : 10;
        else if (heading.includes(word)) score += 6;
        else if (text.includes(word)) score += 1;
        else return [];
      }
      return [{ ...entry, score, snippet: snippetAround(entry.text, words.find((word) => text.includes(word)) ?? "") }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
};
