import type { ChangeSet } from "@codemirror/state";

/** The breaks CodeMirror splits a document at. It counts each as one character, also CRLF. */
const LINE_BREAK = /\r\n?|\n/g;

/** `raw` as CodeMirror's document reads it, so offsets in the two are the same. */
export const toLf = (raw: string) => raw.replace(LINE_BREAK, "\n");

/** The line ending `raw` uses most; LF when it has none. */
export const lineEnding = (raw: string) => {
  const counts = { "\n": 0, "\r\n": 0, "\r": 0 };
  for (const lineBreak of raw.match(LINE_BREAK) ?? []) counts[lineBreak as keyof typeof counts]++;
  if (counts["\r\n"] > counts["\n"] && counts["\r\n"] >= counts["\r"]) return "\r\n";
  return counts["\r"] > counts["\n"] ? "\r" : "\n";
};

/**
 * `raw` after an editor change. Everything outside the change keeps its bytes, so a file
 * that mixes line endings stays as it is there; inserted lines end with `eol`.
 */
export const applyChanges = (raw: string, changes: ChangeSet, eol: string) => {
  let out = "";
  let rawAt = 0;
  let docAt = 0;
  const append = (text: string) => {
    // A lone CR meeting an LF would read as one break where the document has two, so it becomes a CRLF.
    out += out.endsWith("\r") && text.startsWith("\n") ? `\n${text}` : text;
  };
  /** Moves to a document offset and returns the raw text passed on the way. */
  const advance = (docTo: number) => {
    const start = rawAt;
    for (;;) {
      const crlf = raw.indexOf("\r\n", rawAt);
      if (crlf === -1 || docAt + crlf - rawAt >= docTo) break;
      docAt += crlf - rawAt + 1;
      rawAt = crlf + 2;
    }
    rawAt += docTo - docAt;
    docAt = docTo;
    return raw.slice(start, rawAt);
  };
  changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    append(advance(from));
    advance(to);
    append(inserted.toString().replaceAll("\n", eol));
  });
  append(raw.slice(rawAt));
  return out;
};
