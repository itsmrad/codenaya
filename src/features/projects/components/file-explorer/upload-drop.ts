export type DroppedUpload = {
  path: string;
  file: File;
};

const readFile = (entry: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => entry.file(resolve, reject));

const readDirectory = (entry: FileSystemDirectoryEntry) =>
  new Promise<FileSystemEntry[]>((resolve, reject) => {
    const reader = entry.createReader();
    const all: FileSystemEntry[] = [];
    const next = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(all);
          return;
        }
        all.push(...batch);
        next();
      }, reject);
    };
    next();
  });

const walk = async (entry: FileSystemEntry, prefix: string): Promise<DroppedUpload[]> => {
  if (entry.isFile) {
    const file = await readFile(entry as FileSystemFileEntry);
    return [{ path: `${prefix}${file.name}`, file }];
  }
  if (!entry.isDirectory) return [];
  const children = await readDirectory(entry as FileSystemDirectoryEntry);
  const nested: DroppedUpload[] = [];
  for (const child of children) {
    nested.push(...(await walk(child, `${prefix}${entry.name}/`)));
  }
  return nested;
};

/** Files from a drop, keeping folder paths when the browser exposes them. */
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
    for (const entry of entries) files.push(...(await walk(entry, "")));
    return { files, foldersSkipped: false };
  }

  const files = [...data.files].map((file) => ({ path: file.name, file }));
  const foldersSkipped = [...data.files].some((file) => file.size === 0 && file.type === "");
  return { files, foldersSkipped };
};

export const filesFromPicker = (list: FileList | File[]): DroppedUpload[] =>
  [...list].map((file) => ({ path: file.name, file }));
