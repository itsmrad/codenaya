/** Enough for a long paragraph or a piece of code; the whole answer is in the chat already. */
export const MAX_QUOTE_CHARS = 2000;

const QUOTED_LINE = /^>(?: |$)/;

/** `text` as a quote for the message box: plain text, so a draft, the queue and a retry keep it as it is. */
export const asQuote = (text: string) => {
  const short = text.length > MAX_QUOTE_CHARS ? `${text.slice(0, MAX_QUOTE_CHARS).trimEnd()}…` : text;
  return short.split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n");
};

/** A message cut where its quoted lines begin and end, in turn. */
export const splitQuotes = (text: string): { quoted: boolean; text: string }[] => {
  const parts: { quoted: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const quoted = QUOTED_LINE.test(line);
    const previous = parts.at(-1);
    const shown = quoted ? line.slice(2) : line;
    if (previous?.quoted === quoted) previous.lines.push(shown);
    else parts.push({ quoted, lines: [shown] });
  }
  return parts.map(({ quoted, lines }) => ({ quoted, text: lines.join("\n") }));
};

/** What the user wrote, without what they quoted. */
export const withoutQuotes = (text: string) =>
  splitQuotes(text).filter(({ quoted }) => !quoted).map((part) => part.text).join("\n").trim();
