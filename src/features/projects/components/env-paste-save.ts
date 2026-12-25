/** Helpers for saving a pasted env file without raising the secret-write rate limit. */

export function retryAfterSeconds(header: string | null): number {
  const seconds = header ? Number.parseInt(header, 10) : Number.NaN;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 60;
}

export function pasteSaveProgressMessage(
  saved: number,
  total: number,
  waitSeconds: number,
): string {
  return `Saved ${saved} of ${total}. Going on in ${waitSeconds} seconds.`;
}

/** Resolves false when the caller aborted, true when the wait finished. */
export async function waitForRetry(
  ms: number,
  isAborted: () => boolean,
  sleep: (ms: number) => Promise<void> = (delay) =>
    new Promise((resolve) => {
      setTimeout(resolve, delay);
    }),
): Promise<boolean> {
  const step = 200;
  let left = ms;
  while (left > 0) {
    if (isAborted()) return false;
    const chunk = Math.min(step, left);
    await sleep(chunk);
    left -= chunk;
  }
  return !isAborted();
}
