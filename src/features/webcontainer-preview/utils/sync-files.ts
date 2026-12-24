import type { WebContainer } from "@webcontainer/api";

import { getRemovedPaths } from "@/features/sandbox-preview/utils/file-tree";

type ContainerFs = Pick<WebContainer["fs"], "mkdir" | "readdir" | "rm" | "writeFile">;

const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/**
 * Removes the files written earlier that the project no longer has. A failed
 * removal stays in `written`, so the next call tries it again.
 */
export const removeStaleFiles = async (fs: ContainerFs, files: { path: string }[], written: Set<string>) => {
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
  written: Set<string>,
) => {
  written.add(path);
  try {
    const dir = parentOf(path);
    if (dir) await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path, content);
  } catch {
    // Best-effort: every sync writes every file again.
  }
};

/** Fetches each binary from its storage URL and writes it into the container. */
export const writeBinaryFiles = async (
  fs: ContainerFs,
  files: { path: string; url: string }[],
  written: Set<string>,
) => {
  await Promise.all(
    files.map(async ({ path, url }) => {
      try {
        const response = await fetch(url);
        if (!response.ok) return;
        await writeOne(fs, path, new Uint8Array(await response.arrayBuffer()), written);
      } catch {
        // Best-effort: the next sync tries again.
      }
    }),
  );
};

/** Brings the container's copy of the project up to date: removals, then writes. */
export const writeProjectFiles = async (
  fs: ContainerFs,
  files: { path: string; content: string }[],
  written: Set<string>,
  binaries: { path: string; url: string }[] = [],
) => {
  await removeStaleFiles(fs, [...files, ...binaries], written);
  await Promise.all(files.map(({ path, content }) => writeOne(fs, path, content, written)));
  await writeBinaryFiles(fs, binaries, written);
};
