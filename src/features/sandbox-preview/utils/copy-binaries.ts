/** Files downloaded at once, so memory holds at most this many. */
const PARALLEL = 6;
/** For the whole copy, so a slow or huge set of pictures can't hold up the preview. */
export const COPY_BINARIES_MS = 60_000;

/**
 * Downloads each file and hands it to `write`, a few at a time. Returns the
 * paths that were written: one that fails, or that the time limit cut off, is
 * left out and stops no other.
 */
export const copyBinaries = async (
  files: { path: string; url: string }[],
  write: (path: string, data: ArrayBuffer, url: string) => Promise<unknown>,
): Promise<string[]> => {
  const signal = AbortSignal.timeout(COPY_BINARIES_MS);
  const written: string[] = [];
  for (let i = 0; i < files.length && !signal.aborted; i += PARALLEL) {
    await Promise.all(files.slice(i, i + PARALLEL).map(async ({ path, url }) => {
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) return;
        await write(path, await response.arrayBuffer(), url);
        written.push(path);
      } catch {
        // Not in the result, so the caller tries it again.
      }
    }));
  }
  return written;
};
