import { describe, expect, it } from "vitest";

import { buildBinaryFileList, getChangedFiles, getRemovedPaths, isRemovablePath } from "./file-tree";

describe("buildBinaryFileList", () => {
  it("lists a stored file with its download URL", () => {
    const folder = { _id: "dir", name: "public", type: "folder" } as never;
    const logo = {
      _id: "logo",
      name: "logo.png",
      type: "file",
      parentId: "dir",
      storageId: "blob",
      storageUrl: "https://storage.example/logo",
    } as never;
    expect(buildBinaryFileList([folder, logo])).toEqual([
      { path: "public/logo.png", url: "https://storage.example/logo" },
    ]);
  });
});

describe("getChangedFiles", () => {
  const synced = new Map([
    ["vite.config.ts", "export default {}"],
    ["src/App.tsx", "old"],
  ]);

  it("skips files the sandbox already has with the same content", () => {
    expect(
      getChangedFiles([{ path: "vite.config.ts", content: "export default {}" }], synced),
    ).toEqual([]);
  });

  it("returns edited and new files", () => {
    expect(
      getChangedFiles(
        [
          { path: "vite.config.ts", content: "export default {}" },
          { path: "src/App.tsx", content: "new" },
          { path: "src/new.ts", content: "" },
        ],
        synced,
      ),
    ).toEqual([
      { path: "src/App.tsx", content: "new" },
      { path: "src/new.ts", content: "" },
    ]);
  });
});

describe("getRemovedPaths", () => {
  it("returns synced paths the project no longer has, and never one it did not sync", () => {
    const synced = new Map([["a.ts", "a"], ["b.ts", "b"], ["failed.ts", undefined]]);
    expect(getRemovedPaths([{ path: "a.ts" }, { path: "new.ts" }], synced)).toEqual(["b.ts", "failed.ts"]);
  });

  it.each(["", ".", "./", "/", "/etc/passwd", "..", "../x", "a/../b", "a//b", "a/", "a\nb", "a\0b"])(
    "refuses %j",
    (path) => expect(isRemovablePath(path)).toBe(false),
  );

  it.each(["a.ts", "src/app/[id]/page.tsx", "it's $(here).ts", "-rf", ".env"])("accepts %j", (path) =>
    expect(isRemovablePath(path)).toBe(true),
  );
});
