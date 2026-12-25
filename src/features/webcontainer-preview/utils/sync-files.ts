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

type Binary = { path: string; url: string };

/** Keeps one container's copy of the project up to date. */
export const createContainerSync = (written: WrittenFiles = new Map()) => {
  let queue: Promise<void> = Promise.resolve();
  let wanted: Binary[] = [];
  let copying: Promise<void> | null = null;

  /** One task at a time, so a late removal or picture can't undo a newer write. */
  const inOrder = (task: () => Promise<void>) => (queue = queue.then(task).catch(() => {}));

  const copyRounds = async (fs: ContainerFs) => {
    let round: Binary[];
    do {
      round = wanted;
      const changed = round.filter(({ path, url }) => written.get(path) !== url);
      await copyBinaries(changed, (path, data, url) =>
        inOrder(async () => {
          // Removed or replaced while it was downloading.
          if (!wanted.some((file) => file.path === path && file.url === url)) return;
          await writeOne(fs, path, new Uint8Array(data), written);
          written.set(path, url);
        }),
      );
    } while (round !== wanted);
    copying = null;
  };

  return {
    /** Before a mount, which only adds files: removes what the project no longer has. */
    prepare: (fs: ContainerFs, files: { path: string }[], binaries: Binary[]) =>
      inOrder(async () => {
        await removeStaleFiles(fs, [...files, ...binaries], written);
        for (const { path } of files) written.set(path, undefined);
        wanted = binaries;
      }),
    /** Removals, then text. Pictures come after, with `copyPictures`, so text never waits for a download. */
    writeText: (fs: ContainerFs, files: { path: string; content: string }[], binaries: Binary[] = []) =>
      inOrder(async () => {
        await removeStaleFiles(fs, [...files, ...binaries], written);
        // Best-effort: every sync writes every text file again.
        await Promise.all(files.map(({ path, content }) => writeOne(fs, path, content, written).catch(() => {})));
        wanted = binaries;
      }),
    /**
     * Copies the new and changed binaries of the last sync. One copy at a time:
     * a call during it makes it go round once more. One that fails is tried
     * again on the next sync.
     */
    copyPictures: (fs: ContainerFs) => (copying ??= copyRounds(fs)),
  };
};
