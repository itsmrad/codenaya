import { userMessageBlocks } from "./shared";

/** The text files attached to a message, apart from what was typed. Without one, the text is untouched. */
export function splitAttachedFiles(content: string) {
  const blocks = userMessageBlocks(content);
  const files = blocks.flatMap((block) => (block.kind === "file" ? [{ name: block.name, text: block.text }] : []));
  if (files.length === 0) return { files, text: content };
  const text = blocks
    .flatMap((block) => (block.kind === "file" ? [] : [block.kind === "quote" ? block.text.replace(/^/gm, "> ") : block.text]))
    .join("\n\n");
  return { files, text };
}

/** A message in one line, as in the queue: its files' names, then its words. */
export function messagePreview(content: string) {
  const { files, text } = splitAttachedFiles(content);
  return [...files.map(({ name }) => name), text].filter(Boolean).join(" · ");
}
