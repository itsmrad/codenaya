// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

const mocks = vi.hoisted(() => ({ save: vi.fn(), release: vi.fn(), restore: vi.fn(), toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("convex/react", () => ({
  useAction: () => mocks.save,
  useMutation: (ref: never) =>
    getFunctionName(ref) === "fileUploads:releaseUpload" ? mocks.release : async () => "https://upload.test",
}));
vi.mock("@/features/conversations/hooks/use-checkpoints", () => ({
  useRestoreCheckpoint: () => mocks.restore,
  undoAction: (onClick: () => void) => ({ label: "Undo", onClick }),
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));

import { useFileUpload } from "./use-file-upload";

let uploads: ReturnType<typeof useFileUpload>;
let root: Root;
const Probe = ({ onRender }: { onRender: (value: typeof uploads) => void }) => {
  onRender(useFileUpload("project" as Id<"projects">));
  return null;
};
const files = (...names: string[]) => names.map((path) => ({ path, file: new File(["x"], path) }));
const start = (...names: string[]) => act(async () => void uploads.upload(files(...names), undefined));
const answer = (...args: Parameters<typeof uploads.answerConflict>) => act(async () => uploads.answerConflict(...args));
const states = () => uploads.rows?.map(({ state }) => state);
const conflict = (canUndo = true) => ({ status: "conflict", name: "a.txt", canUndo });
const saved = (undoCheckpointId: string | null = null) => ({ status: "saved", fileId: "f", name: "a.txt", undoCheckpointId });

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ storageId: "blob" })));
  mocks.release.mockResolvedValue(null);
  mocks.restore.mockResolvedValue("undo");
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe, { onRender: (value) => { uploads = value; } })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("shares the first undo point, and offers Undo although a file failed", async () => {
  mocks.save
    .mockResolvedValueOnce(conflict()).mockResolvedValueOnce(saved("first"))
    .mockResolvedValueOnce(conflict()).mockResolvedValueOnce(saved("first"))
    .mockResolvedValueOnce({ status: "error", message: "Too big" });
  await start("a.txt", "b.txt", "c.txt");
  await answer("replace", true);

  expect(states()).toEqual(["saved", "saved", "failed"]);
  expect(mocks.save.mock.calls[1][0].undoCheckpointId).toBeUndefined();
  expect(mocks.save.mock.calls[3][0]).toMatchObject({ onConflict: "replace", undoCheckpointId: "first" });
  const [, { action }] = mocks.toast.error.mock.calls[0];
  await act(async () => action.onClick());
  expect(mocks.restore).toHaveBeenCalledWith({ checkpointId: "first" });
});

it("says that a replace can't be undone before it replaces", async () => {
  mocks.save.mockResolvedValueOnce(conflict(false)).mockResolvedValueOnce(saved());
  await start("a.txt");
  expect(uploads.conflict?.canUndo).toBe(false);
  await answer("replace", false);
  expect(mocks.save.mock.calls[1][0]).toMatchObject({ onConflict: "replace", withoutUndo: true });
  expect(mocks.toast.success).toHaveBeenCalledWith("Uploaded 1 file", { action: undefined });
});

it("skips every conflict after one answer for all", async () => {
  mocks.save.mockResolvedValueOnce(conflict()).mockResolvedValueOnce(conflict()).mockResolvedValueOnce(saved());
  await start("a.txt", "b.txt", "c.txt");
  await answer("skip", true);
  expect(states()).toEqual(["skipped", "skipped", "saved"]);
  expect(mocks.release).toHaveBeenCalledTimes(2);
});

it("refuses a second upload and keeps the first one's rows", async () => {
  mocks.save.mockResolvedValue(conflict());
  await start("a.txt");
  await start("other.txt");
  expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("still uploading"));
  expect(uploads.rows?.map(({ path }) => path)).toEqual(["a.txt"]);
  await answer("skip", false);
  await start("other.txt");
  expect(uploads.rows?.map(({ path }) => path)).toEqual(["other.txt"]);
});

it("aborts the running request on Cancel", async () => {
  vi.mocked(fetch).mockImplementation((_, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
  }));
  await start("a.txt", "b.txt");
  await act(async () => uploads.cancel());
  expect(states()).toEqual(["cancelled", "cancelled"]);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.toast.error).toHaveBeenCalledWith("Upload stopped. 0 saved.", { action: undefined });
});
