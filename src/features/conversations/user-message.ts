import { splitQuotes } from "./quote";

/** A run of a user message: prose, a quoted part of an answer, or a pasted log / code to show verbatim. */
export interface UserMessageBlock {
  kind: "text" | "code" | "quote";
  text: string;
}

// Lines that read as code or tool output rather than prose: indented lines,
// code frames (`3 | import …`, `  | ^`), stack frames, `path:line` locations,
// statements and lines ending in code punctuation.
const CODE_LINE =
  /^(\s{2,}\S|\s*\d*\s*\|\s|\s*at\s|\s*(import|export|const|let|var|function|return)\b)|^\S*\/\S+:\d+|[{};]\s*$/;

// Closed by a fence at least as long, so an attached file can hold fences of its own. An open one reaches to the end.
const FENCED = /^(`{3,})[^\n]*$([\s\S]*?)(?:^\1`*[ \t]*$|(?![\s\S]))/m;

const isCodeParagraph = (lines: string[]) =>
  lines.length >= 3 &&
  lines.filter((line) => CODE_LINE.test(line)).length * 2 >= lines.length;

/**
 * Splits a user message so pasted logs and code render as monospace blocks:
 * fenced (```) blocks, and paragraphs that are mostly code-like lines. Lines
 * with `> ` before them are a quote, also when they quote code.
 */
export const userMessageBlocks = (content: string): UserMessageBlock[] => {
  const blocks: UserMessageBlock[] = [];
  const push = (kind: UserMessageBlock["kind"], text: string) => {
    const previous = blocks.at(-1);
    if (kind === "text" && previous?.kind === "text") {
      previous.text = `${previous.text}\n\n${text}`;
    } else {
      blocks.push({ kind, text });
    }
  };

  content.split(FENCED).forEach((part, index) => {
    // Text, fence, code, and so on.
    if (index % 3 === 1) return;
    if (index % 3 === 2) {
      const code = part.replace(/^\n|\n$/g, "");
      if (code) push("code", code);
      return;
    }
    for (const run of splitQuotes(part)) {
      if (run.quoted) {
        if (run.text.trim()) push("quote", run.text);
        continue;
      }
      for (const paragraph of run.text.split(/\n\s*\n/)) {
        const text = paragraph.replace(/^\n+|\s+$/g, "");
        if (!text) continue;
        push(isCodeParagraph(text.split("\n")) ? "code" : "text", text);
      }
    }
  });
  return blocks;
};
