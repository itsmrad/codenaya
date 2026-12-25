import { expect, it } from "vitest";

import { markBetween, markLine, nextNoteNumber, noteLines } from "./picture-notes";

const shown = { width: 200, height: 100 };

it("keeps a dragged box in place at another size, and takes a shaky click as a pin", () => {
  const box = markBetween({ x: 20, y: 10 }, { x: 100, y: 50 }, shown);
  expect(markLine(box, { width: 400, height: 200 })).toEqual([
    { x: 40, y: 20 }, { x: 200, y: 20 }, { x: 200, y: 100 }, { x: 40, y: 100 }, { x: 40, y: 20 },
  ]);
  expect(markLine(markBetween({ x: 20, y: 10 }, { x: 24, y: 13 }, shown), shown)).toEqual([{ x: 20, y: 10 }]);
});

it("keeps a box dragged past the edge on the picture", () => {
  expect(markBetween({ x: 100, y: 50 }, { x: 900, y: -40 }, shown)).toEqual([{ x: 0.5, y: 0.5 }, { x: 1, y: 0 }]);
});

it("goes on counting through all pictures of a message", () => {
  const mark = markBetween({ x: 1, y: 1 }, { x: 1, y: 1 }, shown);
  const lines = noteLines([{ mark, text: "bigger" }, { mark, text: "blue" }], nextNoteNumber("Hello"));
  expect(lines).toBe("Note 1 on the picture: bigger\nNote 2 on the picture: blue");
  expect(nextNoteNumber(`Hello\n${lines}`)).toBe(3);
});
