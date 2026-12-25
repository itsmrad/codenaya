import { ConvexError } from "convex/values";
import { expect, it, vi } from "vitest";

import { readAllFiles } from "./read-all-files";

type Part = Awaited<ReturnType<Parameters<typeof readAllFiles>[1]>>;
const file = (_id: string, more: object = {}) => ({ _id, name: _id, type: "file", storageUrl: null, ...more });
const part = (texts: Record<string, string>, next: string | null, files: object[] = []) => ({
  files, texts: Object.entries(texts).map(([fileId, content]) => ({ fileId, content })), next,
}) as unknown as Part;
const tooLarge = async () => { throw new ConvexError({ code: "LIMIT_EXCEEDED", message: "Too much text" }); };

it("reads a normal project in one query", async () => {
  const parts = vi.fn();
  expect(await readAllFiles(async () => [], parts)).toEqual([]);
  expect(parts).not.toHaveBeenCalled();
});

it("reads parts only for a project that is too large", async () => {
  const parts = vi.fn();
  await expect(readAllFiles(async () => { throw new Error("offline"); }, parts)).rejects.toThrow("offline");
  expect(parts).not.toHaveBeenCalled();
});

it("leaves out a file deleted between two parts, and keeps folders, pictures and empty files", async () => {
  const answers = [
    part({ a: "one" }, "2", [
      file("a"), file("gone"), file("empty"), file("src", { type: "folder" }), file("logo", { storageId: "s", storageUrl: "u" }),
    ]),
    part({ empty: "", added: "not in the list" }, null),
  ];
  const parts = vi.fn(async () => answers.shift()!);
  const files = await readAllFiles(tooLarge, parts);
  expect(files.map(({ _id, content }) => [_id, content])).toEqual([
    ["a", "one"], ["empty", ""], ["src", undefined], ["logo", undefined],
  ]);
  expect(parts.mock.calls).toEqual([[null], ["2"]]);
});
