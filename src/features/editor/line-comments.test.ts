import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { type LineComment, commentsMessage, locateComment, quoteLines, selectedLines } from "./line-comments";

const comment = (patch: Partial<LineComment> = {}): LineComment => ({
  id: "1",
  projectId: "p",
  path: "src/app.tsx",
  startLine: 2,
  endLine: 3,
  quote: "two\nthree",
  text: "Make this shorter",
  ...patch,
});

describe("selectedLines", () => {
  const lines = (anchor: number, head: number) =>
    selectedLines(EditorState.create({ doc: "one\ntwo\nthree", selection: { anchor, head } }));

  it("takes the cursor's line when nothing is selected", () => {
    expect(lines(5, 5)).toEqual({ startLine: 2, endLine: 2 });
  });

  it("reads a selection in either direction", () => {
    expect(lines(1, 9)).toEqual({ startLine: 1, endLine: 3 });
    expect(lines(9, 1)).toEqual({ startLine: 1, endLine: 3 });
  });

  it("leaves out a line the selection only touches", () => {
    expect(lines(0, 8)).toEqual({ startLine: 1, endLine: 2 });
  });
});

describe("locateComment", () => {
  it("finds the lines at their place, whatever the line endings", () => {
    expect(locateComment(comment(), "one\r\ntwo\r\nthree\r\nfour")).toEqual({ startLine: 2, endLine: 3 });
    expect(quoteLines("one\r\ntwo\r\nthree", { startLine: 2, endLine: 3 })).toBe("two\nthree");
  });

  it("follows lines that moved", () => {
    expect(locateComment(comment(), "zero\none\n\ntwo\nthree\n")).toEqual({ startLine: 4, endLine: 5 });
    expect(locateComment(comment(), "two\nthree")).toEqual({ startLine: 1, endLine: 2 });
  });

  it("is null when the lines changed, are part of longer ones, or are there twice elsewhere", () => {
    expect(locateComment(comment(), "one\ntwo\nTHREE")).toBeNull();
    expect(locateComment(comment(), "one\nzero\nxtwo\nthree")).toBeNull();
    expect(locateComment(comment(), "two\nthree\nx\ntwo\nthree")).toBeNull();
  });

  it("does not look for blank lines elsewhere", () => {
    expect(locateComment(comment({ startLine: 1, endLine: 1, quote: "" }), "a\n\nb")).toBeNull();
  });
});

describe("commentsMessage", () => {
  it("puts file, lines, code and comment of each into one request", () => {
    const text = commentsMessage([
      { comment: comment(), state: { startLine: 12, endLine: 13 } },
      { comment: comment({ path: "b.ts", text: "Why?" }), state: "changed" },
    ]);
    expect(text).toBe(
      "I left 2 comments on the code. Please work through all of them.\n\n" +
        "Comment 1\nFile: src/app.tsx (Lines 12-13)\n```\ntwo\nthree\n```\nMake this shorter\n\n" +
        "Comment 2\nFile: b.ts (Lines 2-3)\n```\ntwo\nthree\n```\n" +
        "These lines have changed since I wrote this. The code shows them as they were.\nWhy?",
    );
  });

  it("fences code that has fences of its own", () => {
    expect(commentsMessage([{ comment: comment({ quote: "```js\n1\n```" }), state: "unknown" }])).toContain(
      "````\n```js\n1\n```\n````",
    );
  });
});
