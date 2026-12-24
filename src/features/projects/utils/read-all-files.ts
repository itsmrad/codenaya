import type { FunctionReturnType } from "convex/server";

import { getAppError } from "@/lib/convex-error";

import type { api } from "../../../../convex/_generated/api";

type FilesPart = FunctionReturnType<typeof api.files.getFilesPart>;
type ProjectFile = FilesPart["files"][number];

/**
 * A project's files with their text: from one query, or in parts when that
 * refuses a project with too much text. Parts are read one after the other, so
 * a file changed meanwhile is whole, but can be from before or after a change
 * to another one; one added is left out, and one deleted before its text was
 * read is too.
 */
export const readAllFiles = async <T extends ProjectFile>(
  whole: () => Promise<T[]>,
  part: (cursor: string | null) => Promise<FilesPart>,
): Promise<(T | ProjectFile)[]> => {
  try {
    return await whole();
  } catch (error) {
    if (getAppError(error)?.code !== "LIMIT_EXCEEDED") throw error;
  }
  const first = await part(null);
  const texts = new Map<string, string>();
  for (let next: FilesPart | null = first; next; next = next.next === null ? null : await part(next.next)) {
    for (const { fileId, content } of next.texts) texts.set(fileId, content);
  }
  return first.files.flatMap((file) => {
    const content = texts.get(file._id) ?? file.content;
    return file.type === "file" && !file.storageId && content === undefined ? [] : [{ ...file, content }];
  });
};
