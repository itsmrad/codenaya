import { describe, expect, it } from "vitest";

import { BOT_MARKS, GLYPHS, type GlyphData } from "./glyphs";

const all: [string, GlyphData][] = Object.entries(GLYPHS);

describe("GLYPHS", () => {
  it.each(all)("%s has well-formed frames", (_, { frames, still, once }) => {
    for (const frame of frames) {
      expect(frame).toHaveLength(5);
      for (const row of frame) expect(row).toMatch(/^[.#0ox7913]{5}$/);
    }
    expect(frames[still]).toBeDefined();
    if (once) expect(still).toBe(frames.length - 1);
  });

  it("offers 8 different bot marks", () => {
    expect(new Set(BOT_MARKS).size).toBe(8);
  });

  it("draws no two still frames alike", () => {
    const stills = all.map(([, { frames, still }]) => frames[still].join(""));
    expect(new Set(stills).size).toBe(stills.length);
  });
});
