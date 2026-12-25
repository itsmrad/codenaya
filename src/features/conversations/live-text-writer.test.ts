import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_LIVE_TEXT } from "../../../convex/liveText";
import { IDLE_MS, MAX_CLEANED_CHARS, WINDOW_CHARS, WRITE_EVERY_MS, createLiveTextWriter, liveWindow } from "./live-text-writer";

const settle = () => vi.advanceTimersByTimeAsync(0);
const halfEmoji = (text: string) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const setup = (answer: () => Promise<"continue" | "stop"> = async () => "continue") => {
  const writes: { start: number; text: string }[] = [];
  const onStop = vi.fn();
  const writer = createLiveTextWriter((part) => {
    writes.push(part);
    return answer();
  }, onStop);
  return { writer, writes, onStop, texts: () => writes.map(({ text }) => text) };
};

describe("liveWindow", () => {
  it("keeps the end of a long text and says where it starts", () => {
    expect(liveWindow("short")).toEqual({ start: 0, text: "short" });
    const text = `${"a".repeat(5)}${"b".repeat(WINDOW_CHARS)}`;
    expect(liveWindow(text)).toEqual({ start: 5, text: "b".repeat(WINDOW_CHARS) });
    expect(WINDOW_CHARS).toBeLessThanOrEqual(MAX_LIVE_TEXT);
  });

  it("never starts inside an emoji", () => {
    for (const shift of [0, 1, 2, 3]) {
      const text = `${"x".repeat(shift)}${"🙂".repeat(WINDOW_CHARS)}`;
      const { start, text: shown } = liveWindow(text);
      expect(halfEmoji(shown)).toBe(false);
      expect(text.slice(start)).toBe(shown);
      expect(shown.length).toBeGreaterThanOrEqual(WINDOW_CHARS - 1);
    }
  });
});

describe("createLiveTextWriter", () => {
  it("starts empty, then writes whole lines at most every WRITE_EVERY_MS", async () => {
    const { writer, writes, texts } = setup();
    expect(writes).toEqual([{ start: 0, text: "" }]);
    let text = "";
    for (let ms = 0; ms < 10 * WRITE_EVERY_MS; ms += 50) {
      text += `line ${ms}\n`;
      writer.push(text);
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(writes.length).toBeGreaterThan(8);
    expect(writes.length).toBeLessThanOrEqual(11);
    for (const shown of texts()) expect(text.startsWith(shown)).toBe(true);
  });

  it("shows the unfinished line once the model pauses, never half an emoji or tag", async () => {
    const { writer, texts } = setup();
    writer.push("Done. Now the \ud83d");
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(texts()).toEqual(["", "Done. Now the"]);
    writer.push("Done. Now the 🙂 page <thin");
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(texts().at(-1)).toBe("Done. Now the 🙂 page");
    // Whole lines alone would be less than that: not written.
    await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS);
    writer.push("Done. Now the 🙂 page <think");
    await settle();
    expect(texts()).toHaveLength(3);
  });

  it("has one write in flight, and an idle flush waits for it", async () => {
    let finish = () => {};
    const { writer, texts } = setup(() => new Promise((resolve) => (finish = () => resolve("continue"))));
    for (const text of ["One.\n", "One.\nTwo.\n"]) {
      writer.push(text);
      await vi.advanceTimersByTimeAsync(2 * IDLE_MS);
    }
    expect(texts()).toEqual([""]);
    finish();
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(texts()).toEqual(["", "One.\nTwo."]);
  });

  it("carries on after a failed write, with its text in the next", async () => {
    let fail = true;
    const { writer, texts } = setup(async () => {
      if (fail) throw new Error("no");
      return "continue";
    });
    writer.push("One.\n");
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    fail = false;
    await writer.finish("One.\n");
    expect(texts()).toEqual(["", "One.", "One."]);
  });

  it("sends a failed first write again, also when the turn has no text", async () => {
    let fail = true;
    const { writer, texts } = setup(async () => {
      if (fail) throw new Error("no");
      return "continue";
    });
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    fail = false;
    await vi.advanceTimersByTimeAsync(10 * IDLE_MS);
    expect(texts()).toEqual(["", "", ""]);
    await writer.close();
  });

  it("finishes with the whole text, and has nothing in flight afterwards", async () => {
    let open = 0;
    const { writer, texts } = setup(async () => {
      open += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      open -= 1;
      return "continue";
    });
    writer.push("One.\nTwo");
    const finished = writer.finish("One.\nTwo words");
    await vi.advanceTimersByTimeAsync(50);
    await finished;
    expect(open).toBe(0);
    expect(texts().at(-1)).toBe("One.\nTwo words");
    await vi.advanceTimersByTimeAsync(2 * IDLE_MS);
    expect(texts()).toHaveLength(2);
  });

  it("stops writing once told to, and says so once", async () => {
    const { writer, writes, onStop } = setup(async () => "stop");
    await settle();
    writer.push("One.\n");
    await vi.advanceTimersByTimeAsync(2 * IDLE_MS);
    await writer.finish("One.\nTwo.");
    expect(writes).toHaveLength(1);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("leaves a very long text where it was, also at the end", async () => {
    const { writer, writes, texts } = setup();
    writer.push("One.\nTw");
    await vi.advanceTimersByTimeAsync(WRITE_EVERY_MS);
    const long = "One.\nTwo.\n".padEnd(MAX_CLEANED_CHARS + 1, "x");
    writer.push(long);
    await vi.advanceTimersByTimeAsync(2 * IDLE_MS);
    await writer.finish(long);
    expect(writes.length).toBeGreaterThan(1);
    expect(texts().at(-1)).toBe("One.");
  });
});
