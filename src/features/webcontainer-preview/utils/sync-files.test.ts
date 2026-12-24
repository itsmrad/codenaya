import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { writeProjectFiles, type WrittenFiles } from "./sync-files";

const disk = new Map<string, string>();
const fs = {
  mkdir: vi.fn(),
  readdir: vi.fn(async (dir: string) => [...disk.keys()].filter((path) => path.startsWith(`${dir}/`))),
  rm: vi.fn(async (path: string) => void disk.delete(path)),
  writeFile: vi.fn(async (path: string, content: string) => void disk.set(path, content)),
};
let written: WrittenFiles;
const sync = (files: Record<string, string>) =>
  writeProjectFiles(fs as never, Object.entries(files).map(([path, content]) => ({ path, content })), written);

beforeEach(async () => {
  vi.clearAllMocks();
  disk.clear();
  disk.set("node_modules/x/index.js", "dependency");
  written = new Map();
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

describe("WebContainer binaries", () => {
  const download = vi.fn(async () => new Response("png"));
  const syncWith = (content: string, ...binaries: { path: string; url: string }[]) =>
    writeProjectFiles(fs as never, [{ path: "App.tsx", content }], written, binaries);
  const logo = { path: "logo.png", url: "https://blob/1" };

  beforeEach(() => {
    download.mockClear();
    vi.stubGlobal("fetch", download);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("fetches a picture once, not on every text edit, and again when it changes", async () => {
    await syncWith("one", logo);
    await syncWith("two", logo);
    expect(download).toHaveBeenCalledTimes(1);
    expect(disk.has("logo.png")).toBe(true);
    await syncWith("two", { ...logo, url: "https://blob/2" });
    expect(download).toHaveBeenCalledTimes(2);
  });

  it("tries a failed picture again on the next sync, and still writes the others", async () => {
    download.mockResolvedValueOnce(new Response("no", { status: 500 }));
    await syncWith("one", logo, { path: "photo.png", url: "https://blob/3" });
    expect([disk.has("logo.png"), disk.has("photo.png")]).toEqual([false, true]);
    await syncWith("one", logo, { path: "photo.png", url: "https://blob/3" });
    expect(disk.has("logo.png")).toBe(true);
    expect(download).toHaveBeenCalledTimes(3);
  });

  it("forgets a removed picture, so adding it back writes it again", async () => {
    await syncWith("one", logo);
    await syncWith("one");
    expect(disk.has("logo.png")).toBe(false);
    await syncWith("one", logo);
    expect(disk.has("logo.png")).toBe(true);
  });
});
