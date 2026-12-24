import { afterEach, beforeEach, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex-client", () => ({ convex: { query } }));

import type { Id } from "../../../../convex/_generated/dataModel";
import { writeProjectBinaries } from "./write-binaries";

const picture = (name: string, parentId?: string) => ({
  _id: name, name, type: "file", parentId, storageId: name, storageUrl: `https://blob/${name}`,
});
const download = vi.fn<typeof fetch>();
const writeFiles = vi.fn();
const write = (paths?: string[]) =>
  writeProjectBinaries({ writeFiles } as never, "p1" as Id<"projects">, "internal", paths);

beforeEach(() => {
  vi.resetAllMocks();
  download.mockImplementation(async () => new Response("png"));
  vi.stubGlobal("fetch", download);
  query.mockResolvedValue([
    { _id: "public", name: "public", type: "folder" },
    picture("a.png", "public"), picture("b.png"), picture("..\\c.png"),
    { _id: "text", name: "App.tsx", type: "file", content: "x", storageUrl: null },
  ]);
});
afterEach(() => vi.unstubAllGlobals());

it("writes every binary with a safe path under the app", async () => {
  expect((await write()).sort()).toEqual(["b.png", "public/a.png"]);
  expect(writeFiles.mock.calls.map(([[entry]]) => entry.path).sort()).toEqual([
    "/home/user/app/b.png", "/home/user/app/public/a.png",
  ]);
});

it("downloads only the named paths, from the project's own blobs", async () => {
  expect(await write(["public/a.png", "https://evil.test/x"])).toEqual(["public/a.png"]);
  expect(download.mock.calls.map(([url]) => url)).toEqual(["https://blob/a.png"]);
});

it("leaves out what failed to download or to write, and carries on", async () => {
  query.mockResolvedValue(["1", "2", "3"].map((name) => picture(name)));
  download.mockRejectedValueOnce(new Error("offline"));
  writeFiles.mockRejectedValueOnce(new Error("disk full"));
  expect(await write()).toHaveLength(1);
});

it("downloads a few at a time and stops when its time is up", async () => {
  const limit = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
  query.mockResolvedValue(Array.from({ length: 20 }, (_, i) => picture(`${i}.png`)));
  writeFiles.mockImplementation(async () => limit.abort());
  await write();
  expect(download).toHaveBeenCalledTimes(6);
  vi.restoreAllMocks();
});
