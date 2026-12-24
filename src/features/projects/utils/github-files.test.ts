import { expect, it } from "vitest";

import { fileChanges } from "./github-files";

it("names what happened to each file and keeps its patch", () => {
  expect(fileChanges([
    { filename: "a.ts", status: "added", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+a" },
    { filename: "b.ts", status: "removed", additions: 0, deletions: 1, patch: "@@ -1 +0,0 @@\n-b" },
    { filename: "new.ts", previous_filename: "old.ts", status: "renamed", additions: 0, deletions: 0 },
  ])).toEqual([
    { path: "a.ts", previousPath: undefined, status: "added", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+a" },
    { path: "b.ts", previousPath: undefined, status: "deleted", additions: 0, deletions: 1, patch: "@@ -1 +0,0 @@\n-b" },
    { path: "new.ts", previousPath: "old.ts", status: "modified", additions: 0, deletions: 0, patch: null },
  ]);
});

it("leaves out a patch that is too large, and all once the total is", () => {
  const [large] = fileChanges([{ filename: "a", patch: "x".repeat(40_001) }]);
  expect(large.patch).toBeNull();
  const many = fileChanges(Array.from({ length: 12 }, (_, i) => ({ filename: `${i}`, patch: "x".repeat(40_000) })));
  expect(many.filter(({ patch }) => patch !== null)).toHaveLength(10);
});

it("drops characters that would show a line as something else", () => {
  expect(fileChanges([{ filename: "a\u202Ets.js", patch: "+a\u202Eb\n\t c" }])[0]).toMatchObject({
    path: "ats.js",
    patch: "+ab\n\t c",
  });
});
