import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createContainerSync, type WrittenFiles } from "./sync-files";

const disk = new Map<string, string>();
const fs = {
  mkdir: vi.fn(),
  readdir: vi.fn(async (dir: string) => [...disk.keys()].filter((path) => path.startsWith(`${dir}/`))),
  rm: vi.fn(async (path: string) => void disk.delete(path)),
  writeFile: vi.fn(async (path: string, content: string) => void disk.set(path, content)),
};
let written: WrittenFiles;
let container: ReturnType<typeof createContainerSync>;
const sync = (files: Record<string, string>) =>
  container.writeText(fs as never, Object.entries(files).map(([path, content]) => ({ path, content })));

beforeEach(async () => {
  vi.clearAllMocks();
  disk.clear();
  disk.set("node_modules/x/index.js", "dependency");
  written = new Map();
  container = createContainerSync(written);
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
  const syncWith = async (content: string, ...binaries: { path: string; url: string }[]) => {
    await container.writeText(fs as never, [{ path: "App.tsx", content }], binaries);
    await container.copyPictures(fs as never);
  };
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

  it("writes text while a picture downloads, and drops a picture that text replaced meanwhile", async () => {
    let finish!: (response: Response) => void;
    download.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const copying = syncWith("one", logo);
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));

    await sync({ "App.tsx": "two", "logo.png": "text now" });
    expect(disk.get("App.tsx")).toBe("two");
    finish(new Response("png"));
    await copying;
    expect(disk.get("logo.png")).toBe("text now");
  });

  it("copies one set at a time, then what later syncs added, in one more round", async () => {
    let finish!: (response: Response) => void;
    download.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = syncWith("one", logo);
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
    const photo = { path: "photo.png", url: "https://blob/3" };
    const later = [syncWith("two", logo, photo), syncWith("three", logo, photo)];
    await vi.waitFor(() => expect(disk.get("App.tsx")).toBe("three"));
    expect(download).toHaveBeenCalledTimes(1);
    finish(new Response("png"));
    await Promise.all([first, ...later]);
    expect(disk.has("logo.png") && disk.has("photo.png")).toBe(true);
    expect(download).toHaveBeenCalledTimes(2);
  });
});
