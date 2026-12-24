import { describe, expect, it } from "vitest";

import { changeDetail, collapseUnchanged, cutDiff, lineDiff } from "./run-changes";

describe("changeDetail", () => {
  it("uses the web's line counts, or binary / too large", () => {
    expect(changeDetail({ status: "modified", binary: false, tooLarge: false, additions: 12, deletions: 3 })).toBe(
      "Modified · +12 −3",
    );
    expect(changeDetail({ status: "added", binary: true, tooLarge: false })).toBe("Added · binary");
    expect(changeDetail({ status: "deleted", binary: false, tooLarge: true })).toBe("Deleted · too large");
  });
});

describe("lineDiff", () => {
  it("keeps the shared ends and marks the middle", () => {
    expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual({
      block: false,
      lines: [
        { kind: "same", text: "a" },
        { kind: "del", text: "b" },
        { kind: "add", text: "x" },
        { kind: "same", text: "c" },
      ],
    });
  });

  it("keeps an unchanged line between two edits", () => {
    expect(lineDiff("a\nb\nc\nd\ne", "a\nB\nc\nD\ne").lines).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "B" },
      { kind: "same", text: "c" },
      { kind: "del", text: "d" },
      { kind: "add", text: "D" },
      { kind: "same", text: "e" },
    ]);
  });
});

describe("collapseUnchanged", () => {
  it("keeps a change on line 900 visible instead of the first 400 unchanged lines", () => {
    const before = Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join("\n");
    const after = before.replace("line 900", "changed 900");
    const collapsed = collapseUnchanged(lineDiff(before, after).lines);
    const text = collapsed.map((row) => ("text" in row ? row.text : row.label)).join("\n");
    expect(text).toContain("changed 900");
    expect(text).toContain("unchanged lines");
    expect(collapsed.length).toBeLessThan(40);
  });
});

describe("cutDiff", () => {
  it("says when a long diff is cut", () => {
    const lines = Array.from({ length: 5 }, (_, i) => ({ kind: "same" as const, text: String(i) }));
    expect(cutDiff(lines, 5)).toEqual({ lines, cut: false });
    expect(cutDiff(lines, 3)).toEqual({ lines: lines.slice(0, 3), cut: true });
  });
});
