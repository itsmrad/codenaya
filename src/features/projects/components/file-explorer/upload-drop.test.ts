import { describe, expect, it, vi } from "vitest";

import { MAX_UPLOAD_FILES } from "../../upload-limits";
import { filesFromDrop, filesFromPicker } from "./upload-drop";

describe("filesFromPicker", () => {
  it("keeps each picked file under its own name", () => {
    const file = new File(["hi"], "notes.txt", { type: "text/plain" });
    expect(filesFromPicker([file])).toEqual([{ path: "notes.txt", file }]);
  });
});

describe("filesFromDrop", () => {
  const read = vi.fn((name: string) => new File(["x"], name));
  const fileEntry = (name: string) => ({
    isFile: true, name, file: (done: (file: File) => void) => done(read(name)),
  });
  /** Like the browser: at most 100 entries a call, then an empty batch. */
  const folder = (name: string, children: object[]) => ({
    isDirectory: true, name,
    createReader: () => {
      const left = [...children];
      return { readEntries: (done: (batch: object[]) => void) => done(left.splice(0, 100)) };
    },
  });
  const drop = (...entries: object[]) =>
    filesFromDrop({ items: entries.map((entry) => ({ webkitGetAsEntry: () => entry })), files: [] } as unknown as DataTransfer);

  it("keeps folder paths", async () => {
    const { files } = await drop(folder("app", [fileEntry("a.ts"), folder("lib", [fileEntry("b.ts")])]), fileEntry("c.ts"));
    expect(files.map(({ path }) => path)).toEqual(["app/a.ts", "app/lib/b.ts", "c.ts"]);
  });

  it("stops one past the limit instead of walking the whole tree", async () => {
    read.mockClear();
    const packages = Array.from({ length: 200 }, (_, i) => folder(`p${i}`, [fileEntry("index.js")]));
    const { files } = await drop(folder("node_modules", packages), fileEntry("last.ts"));
    expect(files).toHaveLength(MAX_UPLOAD_FILES + 1);
    expect(read).toHaveBeenCalledTimes(MAX_UPLOAD_FILES + 1);
  });

  it("rejects when a file can't be read, so the explorer can say so", async () => {
    const broken = { isFile: true, name: "x", file: (_: unknown, fail: (error: Error) => void) => fail(new Error("gone")) };
    await expect(drop(broken)).rejects.toThrow("gone");
  });
});
