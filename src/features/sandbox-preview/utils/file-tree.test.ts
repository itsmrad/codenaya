import { describe, expect, it } from "vitest";

import { NEXT_APP_STARTER } from "@/features/conversations/inngest/next-starter";
import { TANSTACK_START_STARTER } from "@/features/conversations/inngest/tanstack-start-starter";
import { VITE_REACT_STARTER } from "@/features/conversations/inngest/vite-starter";
import type { Doc } from "../../../../convex/_generated/dataModel";
import { buildBinaryFileList, getChangedFiles, getRemovedPaths, hasStarterPage, isRemovablePath, isUntouchedStarter } from "./file-tree";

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

describe("hasStarterPage", () => {
  it.each([
    ["Vite", VITE_REACT_STARTER, "src/App.tsx"],
    ["Next.js", NEXT_APP_STARTER, "src/app/page.tsx"],
    ["TanStack Start", TANSTACK_START_STARTER, "src/routes/index.tsx"],
  ])("is true for the %s starter until its page is written", (_, starter, page) => {
    expect(hasStarterPage(starter)).toBe(true);
    expect(hasStarterPage(starter.map((file) => (file.path === page ? { ...file, content: "<h1>Habits</h1>" } : file)))).toBe(false);
  });

  it("skips folders and pictures, which have no text", () => {
    expect(hasStarterPage([{}, { content: "" }])).toBe(false);
  });
});

describe("isUntouchedStarter", () => {
  const seeded = VITE_REACT_STARTER.map(({ path, content }) => ({ name: path, content, type: "file", updatedAt: 1_005 }) as Doc<"files">);

  it("is true until any file is written, also while the starter's page is still there", () => {
    expect(isUntouchedStarter(seeded, 1_000)).toBe(true);
    expect(isUntouchedStarter([...seeded, { ...seeded[0], name: "src/hero.tsx", updatedAt: 9_000 }], 1_000)).toBe(false);
  });

  it("is false for files that aren't a starter's", () => {
    expect(isUntouchedStarter([{ ...seeded[0], content: "{}" }], 1_000)).toBe(false);
  });
});
