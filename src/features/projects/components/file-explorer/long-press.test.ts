import { describe, expect, it } from "vitest";

import { isTouchPointer, LONG_PRESS_SLOP_PX, movedPastSlop } from "./long-press";

describe("movedPastSlop", () => {
  it("treats a still finger as a hold", () => {
    expect(movedPastSlop({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(false);
    expect(movedPastSlop({ x: 10, y: 10 }, { x: 10 + LONG_PRESS_SLOP_PX, y: 10 })).toBe(false);
  });

  it("treats a scroll as movement past the slop", () => {
    expect(movedPastSlop({ x: 10, y: 10 }, { x: 10, y: 10 + LONG_PRESS_SLOP_PX + 1 })).toBe(true);
  });
});

describe("isTouchPointer", () => {
  it("starts a hold only for touch and pen", () => {
    expect(isTouchPointer("touch")).toBe(true);
    expect(isTouchPointer("pen")).toBe(true);
    expect(isTouchPointer("mouse")).toBe(false);
  });
});
