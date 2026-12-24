import { ConvexError } from "convex/values";
import type { FunctionReturnType } from "convex/server";

import { getAppError } from "@/lib/convex-error";

import type { api } from "../../../../convex/_generated/api";

type FilesPart = FunctionReturnType<typeof api.files.getFilesPart>;
type ProjectFile = FilesPart["files"][number];
type ReadPart = (cursor: string | null) => Promise<FilesPart>;

/** What one query reads, or null when that refuses a project with too much text. */
const readWhole = async <T>(whole: () => Promise<T[]>) => {
  try {
    return await whole();
  } catch (error) {
    if (getAppError(error)?.code !== "LIMIT_EXCEEDED") throw error;
    return null;
  }
};

/** Reads every part, one after the other, and hands on their texts. Returns the files as the first part lists them. */
const readParts = async (part: ReadPart, onText: (fileId: string, content: string) => void) => {
  const first = await part(null);
  for (let next: FilesPart | null = first; next; next = next.next === null ? null : await part(next.next)) {
    for (const { fileId, content } of next.texts) onText(fileId, content);
  }
  return first.files;
};

/**
 * A project's files with their text: from one query, or in parts when that
 * refuses a project with too much text. Parts are read one after the other, so
 * a file changed meanwhile is whole, but can be from before or after a change
 * to another one; one added is left out, and one deleted before its text was
 * read is too. For what must be one moment, use `readFilesAtOneMoment`.
 */
export const readAllFiles = async <T extends ProjectFile>(
  whole: () => Promise<T[]>,
  part: ReadPart,
): Promise<(T | ProjectFile)[]> => {
  const all = await readWhole(whole);
  if (all) return all;
  const texts = new Map<string, string>();
  const files = await readParts(part, (id, content) => texts.set(id, content));
  return files.flatMap((file) => {
    const content = texts.get(file._id) ?? file.content;
    return file.type === "file" && !file.storageId && content === undefined ? [] : [{ ...file, content }];
  });
};

const MAX_TRIES = 3;

/** The list without its download links, which are made anew on each read. */
const listOf = (files: ProjectFile[]) => JSON.stringify(files.map((file) => ({ ...file, storageUrl: null })));

/**
 * `readAllFiles` for what replaces a copy elsewhere, where a mix of two moments
 * would undo or delete files. Reads the parts a second time: when both readings
 * are the same, the project was like that between them. Otherwise it starts
 * over, and refuses with a `CONFLICT` when the project keeps changing.
 */
export const readFilesAtOneMoment = async <T extends ProjectFile>(
  whole: () => Promise<T[]>,
  part: ReadPart,
): Promise<(T | ProjectFile)[]> => {
  const all = await readWhole(whole);
  if (all) return all;
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const texts = new Map<string, string>();
    const files = await readParts(part, (id, content) => texts.set(id, content));
    // Compared as they come, so memory holds the project once.
    const again = new Set<string>();
    let same = true;
    const list = await readParts(part, (id, content) => {
      again.add(id);
      if (texts.get(id) !== content) same = false;
    });
    if (same && again.size === texts.size && listOf(list) === listOf(files)) {
      return files.map((file) => ({ ...file, content: texts.get(file._id) ?? file.content }));
    }
  }
  throw new ConvexError({
    code: "CONFLICT",
    message: "The project's files kept changing while they were read, so nothing was sent. Try again once nothing is editing them.",
  });
};
