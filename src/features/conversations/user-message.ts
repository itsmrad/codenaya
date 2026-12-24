import { announcedFile } from "./attached-documents";
import { splitQuotes } from "./quote";

/** A run of a user message: prose, a quoted part of an answer, a pasted log / code to show verbatim, or an attached file. */
export type UserMessageBlock = { kind: "text" | "code" | "quote"; text: string } | { kind: "file"; name: string; text: string };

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
  const push = (kind: "text" | "code" | "quote", text: string) => {
    const previous = blocks.at(-1);
    if (kind === "text" && previous?.kind === "text") {
      previous.text = `${previous.text}\n\n${text}`;
    } else {
      blocks.push({ kind, text });
    }
  };

  let file: ReturnType<typeof announcedFile>;
  content.split(FENCED).forEach((part, index, parts) => {
    // Text, fence, code, and so on.
    if (index % 3 === 1) return;
    if (index % 3 === 2) {
      const code = part.replace(/^\n|\n$/g, "");
      if (file) blocks.push({ kind: "file", name: file.name, text: code });
      else if (code) push("code", code);
      return;
    }
    // The line right before a fence.
    const line = part.slice(part.lastIndexOf("\n", part.length - 2) + 1, -1);
    file = index + 1 < parts.length ? announcedFile(line) : undefined;
    const words = file ? part.slice(0, -line.length - 1) + file.before : part;
    for (const run of splitQuotes(words)) {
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
