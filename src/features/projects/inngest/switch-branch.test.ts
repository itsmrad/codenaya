import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutation: vi.fn(),
  query: vi.fn(),
  archive: vi.fn(),
  git: { getCommit: vi.fn(), getTree: vi.fn() },
}));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/features/projects/server/github-token", () => ({ requireJobGithubToken: async () => "gho_test" }));
vi.mock("@/features/projects/server/github-archive", () => ({ readRepoArchive: mocks.archive }));
vi.mock("@/inngest/client", () => ({ inngest: { createFunction: (_config: unknown, handler: unknown) => handler } }));
vi.mock("octokit", () => ({
  Octokit: class {
    rest = { git: mocks.git };
  },
  RequestError: class extends Error {},
}));

import { userMessage } from "../server/user-error";
import { pullFromGithub } from "./pull-from-github";
import { gitBlobSha } from "./push-to-github";

const LINKED = { repo: "octocat/widgets", branch: "main", lastSyncedSha: "sent", lastSyncedAt: 1 };
/** What the last commit sent, the checkpoint and the project hold, by path. */
let sent: Record<string, string>;
let checkpoint: Record<string, string>;
let files: Record<string, string>;
let sync: object;

const rows = (tree: Record<string, string>) =>
  Object.entries(tree).map(([path, content]) => ({ _id: path, name: path, path, type: "file", content, storageUrl: null }));
/** One attempt of the job, switching to "shop". */
const run = () =>
  (pullFromGithub as unknown as (ctx: unknown) => Promise<unknown>)({
    event: { data: { projectId: "p1", userId: "user_1", sha: "abc1234def", branch: "shop" } },
    step: { run: (_name: string, fn: () => unknown) => fn() },
  });
const reason = () => run().then(() => undefined, (error: Error) => userMessage(error));
const calls = (name: string) =>
  mocks.mutation.mock.calls.filter(([fn]) => getFunctionName(fn).endsWith(`:${name}`)).map(([, args]) => args);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  sent = { "index.html": "v1" };
  checkpoint = { "index.html": "v1" };
  files = { "index.html": "v1" };
  sync = LINKED;
  mocks.mutation.mockImplementation(async (fn) => (getFunctionName(fn).endsWith("createPullCheckpoint") ? "cp_1" : null));
  mocks.query.mockImplementation(async (fn) => {
    const name = getFunctionName(fn);
    if (name === "system:getCheckpointFilesWithUrls") return rows(checkpoint);
    if (name === "files:getTransferFiles" || name === "system:getProjectFiles") return rows(files);
    return { _id: "p1", ownerId: "user_1", githubSync: sync };
  });
  mocks.git.getCommit.mockResolvedValue({ data: { tree: { sha: "tree" } } });
  mocks.git.getTree.mockImplementation(async () => ({
    data: {
      truncated: false,
      tree: Object.entries(sent).map(([path, text]) => ({ path, type: "blob", mode: "100644", sha: gitBlobSha(Buffer.from(text)) })),
    },
  }));
  mocks.archive.mockResolvedValue({
    folders: [],
    files: [{ path: "index.html", content: Buffer.from("shop") }],
    skipped: [],
  });
});
afterEach(() => { vi.unstubAllEnvs(); });

it("takes the branch's files and links the project to it, after a checkpoint", async () => {
  await run();
  expect(calls("createPullCheckpoint")).toMatchObject([{ label: "Before pull of shop @ abc1234" }]);
  expect(calls("applyPulledFiles").at(-1).entries).toEqual([{ path: "index.html", type: "file", content: "shop" }]);
  expect(calls("finishPull")).toMatchObject([{ sha: "abc1234def", branch: "shop" }]);
});

it.each([
  ["an edited file", { "index.html": "mine" }],
  ["a new file", { "index.html": "v1", "new.html": "mine" }],
  ["a deleted file", {}],
])("writes nothing while %s isn't on GitHub", async (_, tree) => {
  checkpoint = files = tree as Record<string, string>;
  expect(await reason()).toMatch(/1 changed file isn't on GitHub yet/);
  expect(calls("applyPulledFiles")).toEqual([]);
  expect(calls("finishPull")).toEqual([]);
});

it.each([
  ["a pull request is open", { pullRequest: { number: 7, url: "", branch: "b", headSha: "sent", headAt: 2 } }, /Pull request #7 is still open/],
  ["the work is on the sync branch", { syncBranchSha: "sent", syncBranchAt: 2 }, /Your changes are on codenaya-sync/],
])("writes nothing while %s", async (_, changes, message) => {
  sync = { ...LINKED, ...changes };
  expect(await reason()).toMatch(message);
  expect(calls("applyPulledFiles")).toEqual([]);
});

it("stops when a file is edited after the checkpoint, but not on what an earlier attempt wrote", async () => {
  files = { "index.html": "edited meanwhile" };
  expect(await reason()).toMatch(/changed while switching/);
  expect(calls("applyPulledFiles")).toEqual([]);

  files = { "index.html": "shop" };
  await run();
  expect(calls("finishPull")).toHaveLength(1);
});
