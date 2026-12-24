import { describe, expect, it } from "vitest";

import { type Reveal, SMOOTH_CHARS, TICKS, TICK_MS, finishReply, followLive, revealMore, revealedMarkdown, showAll } from "./live-reply";

const row = (text: string, fields: { turn?: number; attempt?: number; start?: number } = {}) => ({ turn: 1, attempt: 0, start: 0, text, ...fields });
/** A reply watched from before its first write. */
const watch = (...writes: Parameters<typeof followLive>[1][]) =>
  writes.reduce<Reveal>((reveal, write) => followLive(reveal, write), followLive(null, null));

describe("live text", () => {
  it("shows nothing without a row, without text, or before the next turn writes", () => {
    for (const live of [null, row(""), row("", { turn: 2, attempt: -1 })]) expect(revealedMarkdown(watch(live))).toBe("");
  });

  it("shows text at once that was there when the page opened", () => {
    expect(revealedMarkdown(followLive(null, row("Half a reply")))).toBe("Half a reply");
  });

  it("reveals a write little by little, all of it before a second has passed", () => {
    const text = "word ".repeat(400);
    let reveal = watch(row(""), row(text));
    expect(reveal.shown).toBe(0);
    let ticks = 0;
    for (; reveal.shown < text.length; ticks += 1) {
      const before = reveal.shown;
      reveal = revealMore(reveal);
      expect(reveal.shown).toBeGreaterThan(before);
    }
    expect(ticks).toBeGreaterThan(1);
    expect(ticks * TICK_MS).toBeLessThan(1_000);
    expect(ticks).toBeLessThanOrEqual(TICKS);
  });

  it("shows more of a very long text at once", () => {
    const reveal = watch(row("x".repeat(SMOOTH_CHARS)), row("x".repeat(SMOOTH_CHARS + 100)));
    expect(reveal.shown).toBe(SMOOTH_CHARS + 100);
  });

  it("keeps the start it has seen when the row drops it", () => {
    const seen = showAll(watch(row("one two ")));
    const later = showAll(followLive(seen, row("two three", { start: 4 })));
    expect(revealedMarkdown(later)).toBe("one two three");
    expect(followLive(later, row("two three", { start: 4 }))).toBe(later);
  });

  it("says so when only the end of a long text is here, also after missed writes", () => {
    expect(revealedMarkdown(followLive(null, row("cut line\nNext line", { start: 90 })))).toBe("…\n\nNext line");
    expect(revealedMarkdown(followLive(null, row("cut", { start: 90 })))).toBe("…cut");
    expect(revealedMarkdown(watch(row("one"), row("far on", { start: 90 })))).toBe("…far on");
  });

  it("starts over for a new attempt, and marks that it took the place of text", () => {
    const seen = showAll(watch(row("First try")));
    const again = followLive(seen, row("", { attempt: 1 }));
    expect(again).toMatchObject({ text: "", retried: true });
    expect(followLive(again, row("Second", { attempt: 1 }))).toMatchObject({ text: "Second", shown: 0, retried: true });
    expect(followLive(seen, row("", { turn: 2 }))).toMatchObject({ retried: false });
  });
});

describe("the end of a reply", () => {
  const seen = { ...watch(row("Built the page. It has")), shown: 15 };

  it.each([
    { name: "history shows in full", before: null, text: "Done.", shown: 5, streamed: false },
    { name: "a reply that was not streamed types out", before: watch(null), text: "Done.", shown: 0, streamed: false },
    { name: "a reply that continues the text goes on from it", before: seen, text: "Built the page. It has a form.", shown: 15, streamed: true },
    { name: "also when the front was missing", before: { ...seen, start: 9 }, text: "Hello. Built the page. It has a form.", shown: 22, streamed: true },
    { name: "a reply that reads otherwise shows in full", before: seen, text: "Something went wrong.", shown: 21, streamed: true },
  ])("$name", ({ before, text, shown, streamed }) => {
    const reply = finishReply(before, text);
    expect(reply).toMatchObject({ text, shown, streamed });
    expect(finishReply(reply, text)).toBe(reply);
    expect(revealedMarkdown(showAll(reply))).toBe(text);
  });
});

it("holds back a line whose look depends on the rest of it", () => {
  const shownOf = (text: string) => revealedMarkdown(showAll(watch(row(text))));
  for (const [text, shown] of [
    ["Look:\n\n| a |", "Look:\n\n"],
    ["Look:\n\n| a |\n", "Look:\n"],
    ["Look:\n\n| a |\n| -", "Look:\n"],
    ["Look:\n\n| a |\n| - |\n", "Look:\n\n| a |\n| - |\n"],
    ["Look:\n\n| a |\n| - |\n| 1", "Look:\n\n| a |\n| - |\n"],
    ["Look:\n\n| a |\n| - |\n| 1 |", "Look:\n\n| a |\n| - |\n| 1 |"],
    ["Look:\n\n| a | b |\n| - |", "Look:\n"],
    ["Look:\n\n| a | b |\n| - | - |\n| 1 |", "Look:\n\n| a | b |\n| - | - |\n"],
    ["Then:\n~5 minutes to deploy.", "Then:\n~5 minutes to deploy."],
    ["Code:\n~~~ts", "Code:\n"],
    ["Code:\n``", "Code:\n"],
    ["Code:\n```ts", "Code:\n"],
    ["Code:\n```ts\nlet a", "Code:\n```ts\nlet a"],
    ["Use `npm i` and", "Use `npm i` and"],
    ["`npm i` installs", "`npm i` installs"],
  ]) expect(shownOf(text)).toBe(shown);
});

it("holds a chart back until its block is whole", () => {
  const shown = (text: string) => revealedMarkdown(showAll(followLive(null, { messageId: "m", turn: 1, attempt: 0, start: 0, text } as never)));
  const chart = '```chart\n{"type":"bar"}\n```';
  for (let end = 1; end < chart.length; end += 1) expect(shown(`Look:\n\n${chart.slice(0, end)}`).trim()).toBe("Look:");
  expect(shown(`Look:\n\n${chart}\nMore`)).toBe(`Look:\n\n${chart}\nMore`);
  expect(shown("```ts\nlet a")).toBe("```ts\nlet a");
});
