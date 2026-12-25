import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { APP_NOT_OPENING, BUILD_CHECK_UNFINISHED, BUILD_NOT_CHECKED, BUILD_VERIFIED } from "@/features/conversations/agent-steps";

import { PICTURE_FAILED } from "../pinned-pages";
import { WANTED_POLL_MS } from "../server/take-pictures";
import { takePinPicture } from "./take-pin-picture";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), upload: vi.fn(), create: vi.fn(), kill: vi.fn(), check: vi.fn() }));
vi.mock("@/inngest/client", () => ({
  inngest: { createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }) },
}));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/lib/upload-blob", () => ({ uploadBlob: mocks.upload }));
vi.mock("@/features/sandbox-preview/server/provider/registry", () => ({ getSandboxPool: () => ({ create: mocks.create }) }));
vi.mock("@/features/conversations/inngest/tools/check-build", () => ({
  STEP_BUDGET_MS: 240_000, SANDBOX_TIMEOUT_MS: 300_000,
  readCheckInput: async () => ({ files: [], paths: new Set(), secrets: [], hasNoVariables: false, setup: undefined }),
  checkProjectBuild: mocks.check,
}));

const step = { run: (_name: string, fn: () => unknown) => fn() };
const take = () => (takePinPicture as unknown as (context: object) => Promise<void>)({ event: { data: { pinId: "pin_1", userId: "u" } }, step });
const written = () => mocks.mutation.mock.calls.map(([ref, { result, storageId }]) => [getFunctionName(ref), result ?? storageId]);
const picture = new Uint8Array([0xff, 0xd8, 0xff]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockReset().mockResolvedValue({ projectId: "p1", path: "/pricing" });
  mocks.mutation.mockReset().mockResolvedValue(true);
  mocks.upload.mockReset().mockResolvedValue("blob_1");
  mocks.kill.mockReset().mockResolvedValue(undefined);
  mocks.create.mockReset().mockResolvedValue({ kill: mocks.kill });
  mocks.check.mockReset().mockImplementation(async ({ onPages }) => {
    onPages([{ picture }]);
    return BUILD_VERIFIED;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("opens the page in a sandbox of its own, keeps the picture and ends the sandbox", async () => {
  await take();
  expect(mocks.check).toHaveBeenCalledWith(expect.objectContaining({ pages: ["/pricing"], hasEnvVars: true, sandbox: { kill: mocks.kill } }));
  expect(written()).toEqual([["pinnedPages:finish", { pictureId: "blob_1" }]]);
  expect(mocks.kill).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("starts no sandbox for a page that was unpinned before its turn", async () => {
  mocks.query.mockResolvedValue(null);
  await take();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.mutation).not.toHaveBeenCalled();
});

test("ends the sandbox soon after the page is unpinned, not when that can't be told", async () => {
  let end = (_result: string) => {};
  mocks.check.mockReturnValue(new Promise<string>((resolve) => { end = resolve; }));
  const done = take();
  await vi.advanceTimersByTimeAsync(WANTED_POLL_MS);
  mocks.query.mockRejectedValueOnce(new Error("down"));
  await vi.advanceTimersByTimeAsync(WANTED_POLL_MS);
  expect(mocks.kill).not.toHaveBeenCalled();
  mocks.query.mockResolvedValue(null);
  await vi.advanceTimersByTimeAsync(WANTED_POLL_MS);
  expect(mocks.kill).toHaveBeenCalledOnce();
  end(BUILD_CHECK_UNFINISHED);
  await done;
});

test("releases the upload when nobody takes it", async () => {
  mocks.mutation.mockResolvedValueOnce(false);
  await take();
  expect(written()).toEqual([["pinnedPages:finish", { pictureId: "blob_1" }], ["system:releaseUpload", "blob_1"]]);
});

test.each([
  [`${BUILD_CHECK_UNFINISHED} (timeout: SECRET)`, "The build did not finish. Try again."],
  ["Error: Build failed. SECRET", "The app doesn't build right now. Fix that, then try again."],
  [`${APP_NOT_OPENING}. SECRET`, "The app builds, but its first page could not be opened in a browser."],
  [BUILD_VERIFIED, "The app builds, but its first page could not be opened in a browser."],
  [BUILD_NOT_CHECKED, "This kind of project can't be opened for a picture."],
])("says why there is no picture after %j", async (result, note) => {
  mocks.check.mockResolvedValue(result);
  await take();
  expect(written()).toEqual([["pinnedPages:finish", { note }]]);
});

test("a sandbox that can't start leaves a failed pin, never a waiting one", async () => {
  mocks.create.mockRejectedValue(new Error("no room"));
  await take();
  expect(written()).toEqual([["pinnedPages:finish", { note: PICTURE_FAILED }]]);
});
