import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";

import { isSecretPath } from "../../../convex/secretFiles";

/** A run's changes as text a model can read: hunks with line numbers of the new file, within a budget. */

/** Characters of all patches of one run together, about 15,000 tokens. */
export const MAX_PATCH_CHARS = 60_000;
/** Characters of one file's patch, so a big file leaves room for the others. */
export const MAX_FILE_PATCH_CHARS = 12_000;

const CONTEXT_LINES = 3;

/** Written by tools, long, and nothing to explain. */
const GENERATED_FILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$|\.(?:min\.(?:js|css)|map)$/;

const prefixed = (prefix: string, text: string) => {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => prefix + line).join("\n");
};

/** The changed lines from `before` to `after` with a little context, like a unified diff. */
export function filePatch(before: string, after: string, context = CONTEXT_LINES): string {
  if (before === "") return prefixed("+", after);
  if (after === "") return prefixed("-", before);
  const a = Text.of(before.split("\n"));
  const b = Text.of(after.split("\n"));
  // A chunk ends one past its last line, or at its start when it has none.
  const linesOf = (doc: Text, from: number, to: number) => {
    const first = doc.lineAt(from).number;
    return { first, count: to > from ? doc.lineAt(to - 1).number - first + 1 : 0 };
  };
  const chunks = Chunk.build(a, b, { scanLimit: 500 }).map((chunk) => ({
    old: linesOf(a, chunk.fromA, chunk.toA),
    new: linesOf(b, chunk.fromB, chunk.toB),
  }));

  const out: string[] = [];
  /** The last line of the new file already written. */
  let shown = 0;
  const showTo = (doc: Text, prefix: string, first: number, end: number) => {
    for (let line = first; line < end; line++) out.push(prefix + doc.line(line).text);
  };
  chunks.forEach((chunk, index) => {
    const from = Math.max(shown + 1, chunk.new.first - context);
    if (index === 0 || from > shown + 1) out.push(`@@ line ${from} @@`);
    showTo(b, " ", from, chunk.new.first);
    showTo(a, "-", chunk.old.first, chunk.old.first + chunk.old.count);
    const end = chunk.new.first + chunk.new.count;
    showTo(b, "+", chunk.new.first, end);
    const next = chunks[index + 1]?.new.first ?? b.lines + 1;
    const contextEnd = Math.min(end + context, next);
    showTo(b, " ", end, contextEnd);
    shown = contextEnd - 1;
  });
  return out.join("\n");
}

interface FileSide {
  content?: string;
  storageId?: string;
}

export interface FilePatch {
  path: string;
  status: "added" | "modified" | "deleted";
  /** The changed lines. Unset when `note` says why they are left out. */
  patch?: string;
  note?: string;
}

/** Each change with its patch. Secret files are only named, and what is over the budget says so. */
export function runPatches(
  changes: { path: string; before?: FileSide; after?: FileSide }[],
  context?: number,
): FilePatch[] {
  let left = MAX_PATCH_CHARS;
  return changes.map(({ path, before, after }) => {
    const status = !before ? "added" : !after ? "deleted" : "modified";
    const leftOut = (note: string): FilePatch => ({ path, status, note });
    if (isSecretPath(path)) return leftOut("holds secrets, content not shown");
    if (before?.storageId || after?.storageId) return leftOut("binary file");
    if (GENERATED_FILE.test(path)) return leftOut("generated file, content not shown");
    if (status === "deleted") return leftOut("the whole file was deleted");
    if (left <= 0) return leftOut("content not shown, too many changes");
    const patch = filePatch(before?.content ?? "", after?.content ?? "", context);
    const kept = patch.slice(0, Math.min(MAX_FILE_PATCH_CHARS, left));
    left -= kept.length;
    return { path, status, patch: kept, ...(kept.length < patch.length && { note: "cut off here, the rest is not shown" }) };
  });
}
