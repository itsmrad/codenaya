import type { WebContainer } from "@webcontainer/api";

import { copyBinaries } from "@/features/sandbox-preview/utils/copy-binaries";
import { getRemovedPaths } from "@/features/sandbox-preview/utils/file-tree";

type ContainerFs = Pick<WebContainer["fs"], "mkdir" | "readdir" | "rm" | "writeFile">;

/** Path of each project file in the container, with the URL a binary was copied from. */
export type WrittenFiles = Map<string, string | undefined>;

const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/**
 * Removes the files written earlier that the project no longer has. A failed
 * removal stays in `written`, so the next call tries it again.
 */
export const removeStaleFiles = async (fs: ContainerFs, files: { path: string }[], written: WrittenFiles) => {
  for (const path of getRemovedPaths(files, written)) {
    try {
      // Not recursive: a path that is now a directory is left alone.
      await fs.rm(path).catch((error) => {
        if (!String(error).includes("ENOENT")) throw error; // Already gone is fine.
      });
      written.delete(path);
      // Parents this emptied go too, so a folder can become a file.
      for (let dir = parentOf(path); dir; dir = parentOf(dir)) {
        if ((await fs.readdir(dir)).length > 0) break;
        await fs.rm(dir, { recursive: true });
      }
    } catch {
      // Best-effort: the preview keeps running, and the file is still tracked if it is still there.
    }
  }
};

const writeOne = async (
  fs: ContainerFs,
  path: string,
  content: string | Uint8Array,
  written: WrittenFiles,
) => {
  written.set(path, undefined);
  const dir = parentOf(path);
  if (dir) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path, content);
};

/** Copies new and changed binaries into the container. One that fails is tried again on the next sync. */
export const writeBinaryFiles = async (
  fs: ContainerFs,
  files: { path: string; url: string }[],
  written: WrittenFiles,
) => {
  const changed = files.filter(({ path, url }) => written.get(path) !== url);
  const copied = new Set(await copyBinaries(changed, (path, data) => writeOne(fs, path, new Uint8Array(data), written)));
  for (const { path, url } of changed) if (copied.has(path)) written.set(path, url);
};

/** Brings the container's copy of the project up to date: removals, then writes. */
export const writeProjectFiles = async (
  fs: ContainerFs,
  files: { path: string; content: string }[],
  written: WrittenFiles,
  binaries: { path: string; url: string }[] = [],
) => {
  await removeStaleFiles(fs, [...files, ...binaries], written);
  // Best-effort: every sync writes every text file again.
  await Promise.all(files.map(({ path, content }) => writeOne(fs, path, content, written).catch(() => {})));
  await writeBinaryFiles(fs, binaries, written);
};
