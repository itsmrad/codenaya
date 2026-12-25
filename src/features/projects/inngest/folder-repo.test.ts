import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutation: vi.fn(),
  query: vi.fn(),
  archive: vi.fn(),
  upload: vi.fn(),
  git: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/lib/upload-blob", () => ({ uploadBlob: mocks.upload, UPLOAD_TIMEOUT_MS: 1 }));
vi.mock("@/features/projects/server/github-token", () => ({ requireJobGithubToken: async () => "gho_test" }));
vi.mock("@/features/projects/server/github-archive", () => ({ readRepoArchive: mocks.archive }));
vi.mock("@/features/security/server/scan-stored-project", () => ({ storedScanEnv: async () => [] }));
vi.mock("@/inngest/client", () => ({ inngest: { createFunction: (_config: unknown, handler: unknown) => handler } }));
vi.mock("octokit", () => ({
  RequestError: class extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
  Octokit: class {
    rest = { git: mocks.git };
  },
}));

import { userMessage } from "../server/user-error";
import { syncFolderRepo } from "./folder-repo";
import { gitBlobSha } from "./push-to-github";

const SYNC = { repo: "octocat/api", branch: "main", lastSyncedSha: "a0", lastSyncedAt: 1 };
const ADD = { folder: "api", sync: SYNC };
let own: object | undefined;
let head: string;
let folder: { path: string; content: string }[];

const run = (data: object) =>
  (syncFolderRepo as unknown as (ctx: unknown) => Promise<unknown>)({
    event: { data: { projectId: "p1", userId: "user_1", ...data } },
    step: { run: (_name: string, fn: () => unknown) => fn() },
  });
const reason = (data: object) => run(data).then(() => undefined, (error: Error) => userMessage(error));
const called = () => mocks.mutation.mock.calls.map(([fn]) => getFunctionName(fn).split(":")[1]);
const calls = (name: string) =>
  mocks.mutation.mock.calls.filter(([fn]) => getFunctionName(fn).endsWith(`:${name}`)).map(([, args]) => args);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  own = undefined;
  head = "a0";
  folder = [{ path: "server.ts", content: "v2" }];
  mocks.upload.mockResolvedValue("blob_1");
  mocks.mutation.mockImplementation(async (fn) => (getFunctionName(fn).endsWith("createPullCheckpoint") ? "cp_1" : null));
  mocks.query.mockImplementation(async (fn) =>
    getFunctionName(fn) === "folderRepo:files"
      ? { sync: SYNC, folder: "api", files: folder.map((file) => ({ ...file, storageUrl: null })) }
      : { _id: "p1", githubSync: own });
  mocks.archive.mockResolvedValue({
    folders: ["lib", "dist"],
    files: [
      { path: "server.ts", content: Buffer.from("v1") },
      { path: "lib/logo.png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]) },
    ],
    skipped: [],
  });
  Object.assign(mocks.git, {
    getRef: vi.fn(async () => ({ data: { object: { sha: head } } })),
    getCommit: vi.fn(async () => ({ data: { tree: { sha: "tree" } } })),
    getTree: vi.fn(async () => ({
      data: {
        truncated: false,
        tree: ["server.ts", "old.ts", ".env"].map((path) => ({
          path, type: "blob", mode: "100644", sha: gitBlobSha(Buffer.from("v1")),
        })),
      },
    })),
    createTree: vi.fn(async () => ({ data: { sha: "tree2" } })),
    createCommit: vi.fn(async () => ({ data: { sha: "a1" } })),
    updateRef: vi.fn(async () => ({})),
    createRef: vi.fn(async () => ({})),
  });
});
afterEach(() => { vi.unstubAllEnvs(); });

it("imports every file after a checkpoint, linking the folder before the first write", async () => {
  await run({ add: ADD });
  expect(called()).toEqual([
    "updateExportStatus", "createPullCheckpoint", "link", "writeFiles", "finish", "updateExportStatus",
  ]);
  expect(calls("link")).toMatchObject([{ checkpointId: "cp_1", name: "api", sync: SYNC, count: 3 }]);
  expect(calls("writeFiles")[0].entries).toEqual([
    { path: "lib", type: "folder" },
    { path: "server.ts", type: "file", content: "v1" },
    { path: "lib/logo.png", type: "file", storageId: "blob_1" },
  ]);
  // The project has no repository of its own, so nothing reads as exported.
  expect(calls("updateExportStatus").at(-1).status).toBeUndefined();
});

it.each([
  ["a link", { skipped: ["current"] }, /can't be pulled/],
  ["no files", { files: [], folders: [] }, /has no files to import/],
])("writes nothing when the repository has %s", async (_, change, message) => {
  mocks.archive.mockResolvedValue({ ...(await mocks.archive()), ...change });
  expect(await reason({ add: ADD })).toMatch(message);
  expect(called()).not.toContain("link");
});

it("tells the user why Convex refused, and writes no file after that", async () => {
  mocks.mutation.mockImplementation(async (fn) => {
    if (getFunctionName(fn) === "folderRepo:link") throw new ConvexError({ code: "CONFLICT", message: "The project already has api." });
    return "cp_1";
  });
  expect(await reason({ add: ADD })).toBe("The project already has api.");
  expect(called()).not.toContain("writeFiles");
});

it("pushes the folder as one commit to its own branch, and leaves private files there alone", async () => {
  own = { repo: "octocat/site" };
  await run({});
  expect(mocks.git.createTree).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    owner: "octocat",
    repo: "api",
    tree: [
      { path: "server.ts", mode: "100644", type: "blob", content: "v2" },
      { path: "old.ts", mode: "100644", type: "blob", sha: null },
    ],
  }));
  expect(mocks.git.createCommit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ repo: "api", parents: ["a0"] }));
  expect(mocks.git.updateRef).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ repo: "api", ref: "heads/main", sha: "a1", force: false }));
  expect(calls("saveSync")).toMatchObject([{ folder: "api", expected: SYNC, sync: { ...SYNC, lastSyncedSha: "a1", lastSyncedAt: expect.any(Number) } }]);
  expect(calls("setGithubSync")).toEqual([]);
  expect(calls("updateExportStatus").at(-1)).toMatchObject({ status: "completed", repoUrl: "https://github.com/octocat/site" });
});

it("goes to the sync branch when the branch moved on GitHub", async () => {
  head = "elsewhere";
  await run({});
  expect(mocks.git.updateRef).not.toHaveBeenCalled();
  expect(mocks.git.createRef).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ repo: "api", ref: "refs/heads/codenaya-sync", sha: "a1" }));
  expect(calls("saveSync")).toMatchObject([{ sync: { ...SYNC, syncBranchSha: "a1" } }]);
});

it("sends nothing for an empty folder, or for a secret the user did not accept", async () => {
  folder = [];
  expect(await reason({})).toMatch(/api has no files/);
  folder = [{ path: "server.ts", content: `const key = "${"sk_live_" + "a8Kd92mXq71LpZ0vTr5W"}";` }];
  expect(await reason({})).toMatch(/secret check found/);
  expect(mocks.git.createTree).not.toHaveBeenCalled();
  await run({ acknowledged: true });
  expect(mocks.git.createTree).toHaveBeenCalledOnce();
});
