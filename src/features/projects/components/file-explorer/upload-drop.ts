import { MAX_UPLOAD_FILES } from "../../upload-limits";

export type DroppedUpload = {
  path: string;
  file: File;
};

const readFile = (entry: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => entry.file(resolve, reject));

const readBatch = (reader: FileSystemDirectoryReader) =>
  new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));

/** Adds the files under `entry`, stopping one past the limit: enough for the upload to refuse them. */
const walk = async (entry: FileSystemEntry, prefix: string, files: DroppedUpload[]): Promise<void> => {
  if (files.length > MAX_UPLOAD_FILES) return;
  if (entry.isFile) {
    const file = await readFile(entry as FileSystemFileEntry);
    files.push({ path: `${prefix}${file.name}`, file });
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // The browser hands out a directory in batches; an empty one ends it.
  for (let batch = await readBatch(reader); batch.length > 0; batch = await readBatch(reader)) {
    for (const child of batch) {
      await walk(child, `${prefix}${entry.name}/`, files);
      if (files.length > MAX_UPLOAD_FILES) return;
    }
  }
};

/** Files from a drop, keeping folder paths when the browser exposes them. Over the limit, only one more than it. */
export const filesFromDrop = async (data: DataTransfer): Promise<{
  files: DroppedUpload[];
  foldersSkipped: boolean;
}> => {
  const items = [...data.items];
  const entries = items
    .map((item) => item.webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length > 0) {
    const files: DroppedUpload[] = [];
    for (const entry of entries) await walk(entry, "", files);
    return { files, foldersSkipped: false };
  }

  const files = [...data.files].map((file) => ({ path: file.name, file }));
  const foldersSkipped = [...data.files].some((file) => file.size === 0 && file.type === "");
  return { files, foldersSkipped };
};

export const filesFromPicker = (list: FileList | File[]): DroppedUpload[] =>
  [...list].map((file) => ({ path: file.name, file }));
