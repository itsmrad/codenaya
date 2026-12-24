import { describe, expect, it } from "vitest";

import { MAX_FILE_PATCH_CHARS, MAX_PATCH_CHARS, filePatch, runPatches } from "./run-patch";

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

describe("filePatch", () => {
  it("shows a changed line between three lines of context", () => {
    const before = numbered(20);
    const after = before.with(9, "changed");

    expect(filePatch(before.join("\n"), after.join("\n"))).toBe(
      ["@@ line 7 @@", " line 7", " line 8", " line 9", "-line 10", "+changed", " line 11", " line 12", " line 13"].join("\n"),
    );
  });

  it("starts a new hunk for a change far away, and not for one close by", () => {
    const before = numbered(40);
    const far = before.with(4, "a").with(30, "b");
    const near = before.with(4, "a").with(8, "b");

    expect(filePatch(before.join("\n"), far.join("\n")).match(/@@ line/g)).toHaveLength(2);
    expect(filePatch(before.join("\n"), near.join("\n")).match(/@@ line/g)).toHaveLength(1);
  });

  it("shows as much context as it is asked for", () => {
    const before = numbered(30);

    expect(filePatch(before.join("\n"), before.with(14, "x").join("\n"), 5).split("\n")).toHaveLength(1 + 5 + 2 + 5);
  });

  it("handles lines added and removed at the end", () => {
    expect(filePatch("a\nb\n", "a\nb\nc\n")).toContain("+c");
    expect(filePatch("a\nb\nc\n", "a\nb\n")).toContain("-c");
    expect(filePatch("a\nb", "a\nb\nc")).toContain("+c");
  });

  it("shows a new file as added lines", () => {
    expect(filePatch("", "one\ntwo\n")).toBe("+one\n+two");
  });
});

describe("runPatches", () => {
  it("names a secret file and never shows what is in it", () => {
    const [file] = runPatches([{ path: "app/.env.local", before: { content: "KEY=old" }, after: { content: "KEY=new" } }]);

    expect(file).toEqual({ path: "app/.env.local", status: "modified", note: "holds secrets, content not shown" });
  });

  it("leaves out binary, generated and deleted files, and says so", () => {
    const files = runPatches([
      { path: "logo.png", after: { storageId: "s1" } },
      { path: "package-lock.json", before: { content: "{}" }, after: { content: "{ }" } },
      { path: "old.ts", before: { content: "x" } },
    ]);

    expect(files.map(({ status }) => status)).toEqual(["added", "modified", "deleted"]);
    expect(files.every(({ patch, note }) => patch === undefined && note)).toBe(true);
  });

  it("cuts a long file and stops at the budget of the whole run", () => {
    const files = runPatches(
      Array.from({ length: 10 }, (_, i) => ({ path: `big${i}.ts`, after: { content: "x".repeat(MAX_FILE_PATCH_CHARS * 2) } })),
    );

    expect(files[0].patch).toHaveLength(MAX_FILE_PATCH_CHARS);
    expect(files[0].note).toBeDefined();
    expect(files.reduce((sum, { patch = "" }) => sum + patch.length, 0)).toBe(MAX_PATCH_CHARS);
    expect(files.at(-1)?.patch).toBeUndefined();
  });
});
