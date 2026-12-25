import { partialReplyText } from "./partial-text";

/** At most one write this often while text arrives. */
export const WRITE_EVERY_MS = 400;
/** The model has paused: the unfinished last line is shown too. */
export const IDLE_MS = 800;
/** Only the end of a long text is sent, so a write stays small. Below `MAX_LIVE_TEXT`. */
export const WINDOW_CHARS = 16_000;
/**
 * shortcut: past this the live text stops growing while the reply goes on. Every write cleans
 * the whole text: 2 ms at this length, 0.5 s for a looping model's markup. Clean only the new part if replies get there.
 */
export const MAX_CLEANED_CHARS = 64_000;

/** The end of a text, and how much was dropped before it. Never starts inside an emoji: Convex can't store half of one. */
export const liveWindow = (text: string) => {
  let start = Math.max(0, text.length - WINDOW_CHARS);
  if (/[\udc00-\udfff]/.test(text[start] ?? "") && /[\ud800-\udbff]/.test(text[start - 1] ?? "")) start += 1;
  return { start, text: text.slice(start) };
};

/**
 * Sends the text of a reply being written to its live row, cleaned for the chat. The first write is
 * empty, which clears what an earlier attempt left. One write is in flight at a time, and a failed
 * one never fails the reply: the next carries its text, and the empty one is sent again. `onStop` runs once nobody reads the text.
 *
 * The text is cleaned without file paths, as the check that keeps it from being shown twice
 * does (`partialTextStep` in convex/runEndings.ts).
 */
export function createLiveTextWriter(
  write: (part: { start: number; text: string }) => Promise<"continue" | "stop">,
  onStop: () => void,
) {
  let latest = "";
  /** Length of the cleaned text the row holds, below 0 until the first write went through. */
  let written = -1;
  let checkedAt = Date.now();
  let stopped = false;
  let inFlight: Promise<void> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;

  const send = (shown: string) => {
    inFlight = write(liveWindow(shown)).then(
      (next) => {
        written = shown.length;
        if (next === "continue" || stopped) return;
        stopped = true;
        onStop();
      },
      () => {
        if (written < 0 && !stopped) waitForIdle();
      },
    ).finally(() => {
      inFlight = undefined;
    });
  };
  const flush = (idle: boolean) => {
    if (stopped || inFlight) return;
    checkedAt = Date.now();
    const shown = partialReplyText(latest, { idle });
    if (shown.length > written) send(shown);
  };
  const waitForIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => (inFlight ? waitForIdle() : flush(true)), IDLE_MS);
  };
  send("");

  return {
    /** All of the turn's text so far. */
    push(text: string) {
      if (stopped || text.length === latest.length || text.length > MAX_CLEANED_CHARS) return;
      latest = text;
      waitForIdle();
      if (Date.now() - checkedAt >= WRITE_EVERY_MS) flush(false);
    },
    /** Sends the rest of the finished text and waits for it. */
    async finish(text: string) {
      clearTimeout(idleTimer);
      await inFlight;
      if (text.length > MAX_CLEANED_CHARS) return;
      // Its last line is whole now.
      latest = `${text}\n`;
      flush(false);
      await inFlight;
    },
    /** Sends nothing more, and waits for the write in flight. */
    async close() {
      clearTimeout(idleTimer);
      stopped = true;
      await inFlight;
    },
  };
}
