import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";

import { applyChanges, lineEnding, toLf } from "./line-endings";

test("the ending a file uses most is the one new lines get", () => {
  expect(lineEnding("one line")).toBe("\n");
  expect(lineEnding("a\nb\n")).toBe("\n");
  expect(lineEnding("a\r\nb\r\nc\n")).toBe("\r\n");
  expect(lineEnding("a\nb\nc\r\n")).toBe("\n");
  expect(lineEnding("a\rb\r")).toBe("\r");
});

const edit = (raw: string, changes: Parameters<EditorState["update"]>[0]["changes"], eol = lineEnding(raw)) => {
  const tr = EditorState.create({ doc: raw }).update({ changes });
  const next = applyChanges(raw, tr.changes, eol);
  expect(toLf(next)).toBe(tr.state.doc.toString());
  return next;
};

test("a mixed file keeps every ending outside the edit", () => {
  expect(edit("a\r\nb\nc\rd\r\ne", { from: 4, to: 5, insert: "C" })).toBe("a\r\nb\nC\rd\r\ne");
  expect(edit("a\r\nb\nc\r\nd", [{ from: 0, insert: "x\n" }, { from: 7, insert: "\ny" }])).toBe("x\r\na\r\nb\nc\r\nd\r\ny");
});

test("a lone CR never merges with the LF that an edit puts next to it", () => {
  expect(toLf(edit("a\rX\nb", { from: 2, to: 3 }))).toBe("a\n\nb");
  expect(toLf(edit("a\rb\nc\nd", { from: 2, insert: "\n" }))).toBe("a\n\nb\nc\nd");
});

test("the raw text and the document agree after any series of edits", () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const pick = () => Array.from({ length: random(9) }, () => ["\r\n", "\n", "\r", "a", "bc"][random(5)]).join("");
  for (let round = 0; round < 300; round++) {
    let raw = pick() + pick();
    for (let step = 0; step < 8; step++) {
      const length = toLf(raw).length;
      const [a, b, c, d] = Array.from({ length: 4 }, () => random(length + 1)).sort((x, y) => x - y);
      raw = edit(raw, [{ from: a, to: b, insert: pick() }, { from: c, to: d, insert: pick() }]);
    }
  }
});
