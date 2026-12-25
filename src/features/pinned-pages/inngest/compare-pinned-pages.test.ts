import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { BUILD_CHECK_UNFINISHED, BUILD_VERIFIED } from "@/features/conversations/agent-steps";

import { COMPARISON_FAILED } from "../pinned-pages";
import { comparePinnedPages } from "./compare-pinned-pages";

const mocks = vi.hoisted(() => ({
  query: vi.fn(), mutation: vi.fn(), upload: vi.fn(), create: vi.fn(), kill: vi.fn(), check: vi.fn(), get: vi.fn(), differ: vi.fn(),
}));
vi.mock("@/inngest/client", () => ({
  inngest: { createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }) },
}));
vi.mock("ky", () => ({ default: { get: mocks.get } }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/lib/upload-blob", () => ({ uploadBlob: mocks.upload }));
vi.mock("@/features/sandbox-preview/server/provider/registry", () => ({ getSandboxPool: () => ({ create: mocks.create }) }));
vi.mock("@/features/conversations/inngest/tools/check-build", () => ({
  STEP_BUDGET_MS: 240_000, SANDBOX_TIMEOUT_MS: 300_000,
  readCheckInput: async () => ({ files: [], paths: new Set(), secrets: [], hasNoVariables: true, setup: undefined }),
  checkProjectBuild: mocks.check,
}));
vi.mock("../server/compare-pictures", () => ({ looksDifferent: mocks.differ }));

const step = { run: (_name: string, fn: () => unknown) => fn() };
const compare = () =>
  (comparePinnedPages as unknown as (context: object) => Promise<void>)({ event: { data: { messageId: "m1", userId: "u" } }, step });
const written = () => mocks.mutation.mock.calls.map(([ref, args]) => {
  const { note, pages, storageId } = args as { note?: string; pages?: object[]; storageId?: string };
  return [getFunctionName(ref), storageId ?? note ?? pages];
});
const pin = (id: string) => ({ pinId: id, path: `/${id}`, pictureId: `old_${id}`, pictureUrl: `https://files.test/${id}` });
const asked = { projectId: "p1", superseded: false, pins: [pin("a"), pin("b"), pin("c")] };
const picture = new Uint8Array([0xff, 0xd8, 0xff]);

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockReset().mockResolvedValue(asked);
  mocks.mutation.mockReset().mockResolvedValue(true);
  mocks.upload.mockReset().mockResolvedValue("new_1");
  mocks.kill.mockReset().mockResolvedValue(undefined);
  mocks.create.mockReset().mockResolvedValue({ kill: mocks.kill });
  mocks.get.mockReset().mockReturnValue({ arrayBuffer: async () => new ArrayBuffer(3) });
  mocks.differ.mockReset().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mocks.check.mockReset().mockImplementation(async ({ onPages }) => {
    onPages([{ picture }, { picture }, { note: "The page stays blank." }]);
    return BUILD_VERIFIED;
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("says of each page whether it looks the same, and keeps a picture only of one that differs", async () => {
  await compare();
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(mocks.kill).toHaveBeenCalledOnce();
  expect(mocks.check).toHaveBeenCalledWith(expect.objectContaining({ pages: ["/a", "/b", "/c"] }));
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(written()).toEqual([["pinnedPages:finishComparison", [
    { pinId: "a", pinnedId: "old_a", result: "same" },
    { pinId: "b", pinnedId: "old_b", result: "changed", pictureId: "new_1" },
    { pinId: "c", pinnedId: "old_c", result: "unknown", note: "The page stays blank." },
  ]]]);
});

test("a picture that can't be read leaves its page not compared, and the others stand", async () => {
  mocks.get.mockReturnValueOnce({ arrayBuffer: async () => { throw new Error("gone"); } });
  await compare();
  expect((written()[0][1] as { result: string }[]).map(({ result }) => result)).toEqual(["unknown", "same", "unknown"]);
});

test("starts no sandbox when the files are no longer the run's, or every page was unpinned", async () => {
  mocks.query.mockResolvedValueOnce(asked).mockResolvedValueOnce({ ...asked, superseded: true });
  await compare();
  mocks.query.mockResolvedValue(null);
  await compare();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(written()).toEqual([
    ["pinnedPages:finishComparison", "The project had already changed again."],
    ["pinnedPages:finishComparison", []],
  ]);
});

test("always ends the comparison: no page opened, no sandbox, or nobody takes the uploads", async () => {
  mocks.check.mockResolvedValueOnce(`${BUILD_CHECK_UNFINISHED} (SECRET)`);
  await compare();
  mocks.create.mockRejectedValueOnce(new Error("no room"));
  await compare();
  mocks.mutation.mockResolvedValueOnce(false);
  expect(written()).toEqual([
    ["pinnedPages:finishComparison", "The build did not finish. Try again."],
    ["pinnedPages:finishComparison", COMPARISON_FAILED],
  ]);
  mocks.mutation.mockReset().mockResolvedValueOnce(false).mockResolvedValue(null);
  await compare();
  expect(written().at(-1)).toEqual(["system:releaseUpload", "new_1"]);
});
