import { describe, expect, it } from "vitest";

import { changeDetail, cutDiff, lineDiff } from "./run-changes";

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
    expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "x" },
      { kind: "same", text: "c" },
    ]);
  });
});

describe("cutDiff", () => {
  it("says when a long diff is cut", () => {
    const lines = Array.from({ length: 5 }, (_, i) => ({ kind: "same" as const, text: String(i) }));
    expect(cutDiff(lines, 5)).toEqual({ lines, cut: false });
    expect(cutDiff(lines, 3)).toEqual({ lines: lines.slice(0, 3), cut: true });
  });
});
