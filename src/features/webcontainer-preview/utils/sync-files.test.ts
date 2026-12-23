import { beforeEach, describe, expect, it, vi } from "vitest";

import { writeProjectFiles } from "./sync-files";

const disk = new Map<string, string>();
const fs = {
  mkdir: vi.fn(),
  readdir: vi.fn(async (dir: string) => [...disk.keys()].filter((path) => path.startsWith(`${dir}/`))),
  rm: vi.fn(async (path: string) => void disk.delete(path)),
  writeFile: vi.fn(async (path: string, content: string) => void disk.set(path, content)),
};
let written: Set<string>;
const sync = (files: Record<string, string>) =>
  writeProjectFiles(fs as never, Object.entries(files).map(([path, content]) => ({ path, content })), written);

beforeEach(async () => {
  vi.clearAllMocks();
  disk.clear();
  disk.set("node_modules/x/index.js", "dependency");
  written = new Set();
  await sync({ "App.tsx": "app", "lib/old.ts": "old" });
});

describe("WebContainer file sync", () => {
  it("writes an emptied file as empty", async () => {
    await sync({ "App.tsx": "", "lib/old.ts": "old" });
    expect(disk.get("App.tsx")).toBe("");
  });

  it("removes a renamed file and the folder it emptied, but nothing it did not write", async () => {
    await sync({ "App.tsx": "app", lib: "now a file" });
    expect([...disk.keys()].sort()).toEqual(["App.tsx", "lib", "node_modules/x/index.js"]);
    expect(fs.rm).toHaveBeenCalledWith("lib", { recursive: true });
  });

  it("creates the folder of a new file", async () => {
    await sync({ "src/new.ts": "new" });
    expect(fs.mkdir).toHaveBeenCalledWith("src", { recursive: true });
  });

  it("retries a failed removal on the next sync", async () => {
    fs.rm.mockRejectedValueOnce(new Error("busy"));
    await sync({ "App.tsx": "app" });
    expect(disk.has("lib/old.ts")).toBe(true);
    await sync({ "App.tsx": "app" });
    expect(disk.has("lib/old.ts")).toBe(false);
    expect(written.has("lib/old.ts")).toBe(false);
  });

  it("forgets a file that is already gone", async () => {
    fs.rm.mockRejectedValueOnce(new Error("ENOENT: no such file or directory, unlink 'lib/old.ts'"));
    await sync({ "App.tsx": "app" });
    expect(written.has("lib/old.ts")).toBe(false);
  });
});
