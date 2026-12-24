import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { NonRetriableError } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutation: vi.fn(),
  query: vi.fn(),
  kyGet: vi.fn(),
  createBlob: vi.fn(),
  createTree: vi.fn(),
  createCommit: vi.fn(),
  updateRef: vi.fn(),
  getRef: vi.fn(),
  createRepo: vi.fn(),
  requireToken: vi.fn(),
}));

vi.mock("@/lib/convex-client", () => ({
  convex: { query: mocks.query, mutation: mocks.mutation },
}));
vi.mock("@/features/projects/server/github-token", () => ({
  requireJobGithubToken: mocks.requireToken,
}));
vi.mock("ky", () => ({ default: { get: mocks.kyGet } }));
vi.mock("octokit", () => ({
  RequestError: class extends Error {
    constructor(message: string, public status: number, public response?: { data: unknown }) {
      super(message);
    }
  },
  Octokit: class {
    rest = {
      users: { getAuthenticated: async () => ({ data: { login: "octocat" } }) },
      repos: {
        createForAuthenticatedUser: mocks.createRepo,
      },
      git: {
        getRef: mocks.getRef,
        createBlob: mocks.createBlob,
        createTree: mocks.createTree,
        createCommit: mocks.createCommit,
        updateRef: mocks.updateRef,
      },
    };
  },
}));
// Expose the job handler directly, with its config for `onFailure`; steps run inline.
vi.mock("@/inngest/client", () => ({
  inngest: {
    createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }),
  },
}));

import { RequestError } from "octokit";

import { exportToGithub } from "./export-to-github";
import { asOnFailureReceives } from "./sdk-error.test-utils";

type ProjectFile = {
  _id: string;
  name: string;
  type: "file" | "folder";
  parentId?: string;
  content?: string;
  storageUrl?: string | null;
  updatedAt?: number;
};

type TreeCall = { base_tree?: string; tree: { path: string; content?: string; sha?: string }[] };
const trees = () => mocks.createTree.mock.calls.map(([args]) => args as TreeCall);

/** What Inngest would persist, per step. */
let stepOutputs: unknown[] = [];

const runJob = () =>
  (exportToGithub as unknown as (ctx: unknown) => Promise<unknown>)({
    event: {
      data: { projectId: "p1", repoName: "demo", visibility: "private", userId: "user_1" },
    },
    step: {
      run: async (_name: string, fn: () => unknown) => {
        const output = await fn();
        stepOutputs.push(output);
        return output;
      },
      sleep: async () => {},
    },
  });

/** Runs `onFailure` on `error` as the SDK delivers it, and returns the stored message. */
const storedError = async (error: unknown, fromStep = true) => {
  const { onFailure } = (exportToGithub as unknown as { config: { onFailure: (ctx: unknown) => Promise<void> } }).config;
  await onFailure({
    error: asOnFailureReceives(error, { fromStep }),
    event: { data: { event: { data: { projectId: "p1" } } } },
    step: { run: (_name: string, fn: () => unknown) => fn() },
  });
  return mocks.mutation.mock.calls.at(-1)?.[1].error;
};

const failureOf = (run: Promise<unknown>) =>
  run.then(() => { throw new Error("Expected a failure"); }, (error: Error) => error);

const resetGithub = () => {
  vi.clearAllMocks();
  stepOutputs = [];
  mocks.requireToken.mockResolvedValue("gho_test");
  mocks.createRepo.mockResolvedValue({
    data: { html_url: "https://github.com/octocat/demo", full_name: "octocat/demo", default_branch: "main" },
  });
  mocks.getRef.mockResolvedValue({ data: { object: { sha: "init" } } });
  mocks.createBlob.mockImplementation(async ({ content }) => ({ data: { sha: `sha:${content}` } }));
  mocks.createTree.mockResolvedValue({ data: { sha: "tree" } });
  mocks.createCommit.mockResolvedValue({ data: { sha: "commit" } });
  mocks.mutation.mockImplementation(async (ref) =>
    getFunctionName(ref) === "system:convexNow" ? 9000 : undefined,
  );
};

const projectFiles = (files: ProjectFile[], instructions?: string) =>
  mocks.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref);
    if (name === "system:getProjectById") return { instructions };
    return files.map((file) => ({ updatedAt: 100, ...file }));
  });

describe("exportToGithub", () => {
  beforeEach(() => {
    resetGithub();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  });

  it("uses the repository default branch when it is not main", async () => {
    mocks.createRepo.mockResolvedValue({
      data: { html_url: "https://github.com/octocat/demo", full_name: "octocat/demo", default_branch: "master" },
    });
    projectFiles([{ _id: "a", name: "README.md", type: "file", content: "# hi" }]);

    await runJob();

    expect(mocks.getRef.mock.calls[0][0]).toMatchObject({ ref: "heads/master" });
    expect(mocks.updateRef.mock.calls[0][0]).toMatchObject({ ref: "heads/master", sha: "commit" });
    const linked = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:setGithubSync");
    expect(linked?.[1].githubSync).toMatchObject({ branch: "master" });
  });

  it("commits the project instructions as AGENTS.md, unless the project has its own", async () => {
    projectFiles([{ _id: "a", name: "README.md", type: "file", content: "# hi" }], "Use green.");
    await runJob();
    expect(trees()[0].tree.map((i) => [i.path, i.content])).toEqual([
      ["README.md", "# hi"],
      ["AGENTS.md", "Use green.\n"],
    ]);

    resetGithub();
    projectFiles([{ _id: "a", name: "AGENTS.md", type: "file", content: "mine" }], "Use green.");
    await runJob();
    expect(trees()[0].tree.map((i) => i.content)).toEqual(["mine"]);
  });

  it("commits text inline and binaries as base64 blobs at their full paths", async () => {
    mocks.kyGet.mockResolvedValue({ arrayBuffer: async () => Uint8Array.from([0x89, 0x50, 0x00]).buffer });
    projectFiles([
      { _id: "src", name: "src", type: "folder" },
      { _id: "ui", name: "ui", type: "folder", parentId: "src" },
      { _id: "a", name: "README.md", type: "file", content: "# hi", updatedAt: 300 },
      { _id: "b", name: "button.tsx", type: "file", parentId: "ui", content: "", updatedAt: 700 },
      { _id: "c", name: "logo.png", type: "file", parentId: "src", storageUrl: "https://storage/logo" },
      { _id: "d", name: "lost.bin", type: "file", storageUrl: null },
    ]);

    await expect(runJob()).resolves.toEqual({
      success: true,
      repoUrl: "https://github.com/octocat/demo",
      filesExported: 3,
    });

    expect(mocks.kyGet).toHaveBeenCalledWith("https://storage/logo");
    const logo = Buffer.from([0x89, 0x50, 0x00]).toString("base64");
    expect(mocks.createBlob.mock.calls.map(([a]) => [a.content, a.encoding])).toEqual([[logo, "base64"]]);
    expect(trees()[0].tree.map((i) => [i.path, i.content, i.sha])).toEqual([
      ["README.md", "# hi", undefined],
      // An empty text file is still exported, not skipped as missing content.
      ["src/ui/button.tsx", "", undefined],
      ["src/logo.png", undefined, `sha:${logo}`],
    ]);
    expect(mocks.createCommit.mock.calls[0][0]).toMatchObject({ tree: "tree", parents: ["init"] });
    expect(mocks.getRef.mock.calls[0][0]).toMatchObject({ ref: "heads/main" });
    expect(mocks.updateRef.mock.calls[0][0]).toMatchObject({ ref: "heads/main", sha: "commit" });
    // Fast-forward over the auto_init commit, never forced (#343).
    expect(mocks.updateRef.mock.calls[0][0]).not.toHaveProperty("force");
    // Later changes are pushed to this repo.
    const linked = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:setGithubSync");
    expect(linked?.[1].githubSync).toEqual({
      repo: "octocat/demo",
      branch: "main",
      lastSyncedSha: "commit",
      lastSyncedAt: 9000,
    });

    const statuses = mocks.mutation.mock.calls
      .filter(([ref]) => getFunctionName(ref) === "system:updateExportStatus")
      .map(([, args]) => args.status);
    expect(statuses).toEqual(["exporting", "completed"]);
  });

  it("refuses an oversized project without publishing a partial tree and records the actionable message", async () => {
    mocks.query.mockRejectedValue(new ConvexError({ code: "LIMIT_EXCEEDED", message: "Too many files and folders to export. Remove generated or unused files before retrying." }));
    const error = await failureOf(runJob());
    expect(error.name).toBe("NonRetriableError");
    expect(mocks.createRepo).not.toHaveBeenCalled();
    expect(await storedError(error)).toMatch(/^Too many files and folders to export/);
    expect(mocks.mutation.mock.calls.at(-1)?.[1]).toMatchObject({ status: "failed" });
  });

  it("sends 400 text files in one tree request and no blob requests", async () => {
    projectFiles(Array.from({ length: 400 }, (_, i) => ({ _id: `f${i}`, name: `f${i}.ts`, type: "file" as const, content: `text ${i}` })));

    await expect(runJob()).resolves.toMatchObject({ filesExported: 400 });

    expect(mocks.createBlob).not.toHaveBeenCalled();
    expect(mocks.createTree).toHaveBeenCalledTimes(1);
    expect(trees()[0].tree).toHaveLength(400);
    // File text stays inside its step: step output is persisted and capped.
    expect(JSON.stringify(stepOutputs)).not.toContain("text 399");
  });

  it.each([
    ["many files", 1201, "x", [500, 500, 201]],
    ["large files", 6, "x".repeat(900_000), [4, 2]],
  ])("splits the tree for %s, each part built on the one before", async (_case, count, content, sizes) => {
    mocks.createTree.mockImplementation(async () => ({ data: { sha: `tree${mocks.createTree.mock.calls.length}` } }));
    projectFiles(Array.from({ length: count }, (_, i) => ({ _id: `f${i}`, name: `f${i}`, type: "file" as const, content })));

    await runJob();

    expect(trees().map((call) => call.tree.length)).toEqual(sizes);
    expect(trees().map((call) => call.base_tree)).toEqual(sizes.map((_, i) => (i ? `tree${i}` : undefined)));
    expect(mocks.createCommit.mock.calls[0][0].tree).toBe(`tree${sizes.length}`);
  });

  const unprocessable = (errors: { field: string; message: string }[]) =>
    new (RequestError as unknown as new (message: string, status: number, response: unknown) => Error)(
      "Repository creation failed.", 422, { data: { errors } },
    );

  it("fails a taken repository name at once, naming the problem", async () => {
    mocks.createRepo.mockRejectedValue(unprocessable([{ field: "name", message: "name already exists on this account" }]));

    const error = await failureOf(runJob());

    expect(error.name).toBe("NonRetriableError");
    expect(mocks.createTree).not.toHaveBeenCalled();
    expect(await storedError(error)).toBe("You already have a repository named demo. Pick another name.");
  });

  it.each([
    ["another problem with the name", [{ field: "name", message: "name is too long (maximum is 100 characters)" }]],
    ["another field", [{ field: "visibility", message: "already exists" }]],
    ["no details", []],
  ])("does not report a 422 with %s as a taken name", async (_case, errors) => {
    const refusal = unprocessable(errors);
    mocks.createRepo.mockRejectedValue(refusal);

    await expect(runJob()).rejects.toBe(refusal);
  });

  it("stops before touching anything when the user does not own the project", async () => {
    mocks.requireToken.mockRejectedValue(new Error("Project not found"));

    await expect(runJob()).rejects.toThrow("Project not found");
    expect(mocks.requireToken).toHaveBeenCalledWith({ internalKey: "test-key", userId: "user_1", projectId: "p1" });
    expect(mocks.mutation).not.toHaveBeenCalled();
    expect(mocks.createRepo).not.toHaveBeenCalled();
  });

  it("is still cancelled by the export cancel event", () => {
    const { config } = exportToGithub as unknown as { config: { cancelOn: unknown } };
    expect(config.cancelOn).toEqual([
      { event: "github/export.cancel", if: "event.data.projectId == async.data.projectId" },
    ]);
  });

  it.each<[string, ProjectFile[]]>([
    ["no files", [{ _id: "src", name: "src", type: "folder" }]],
    ["no file with content", [{ _id: "d", name: "lost.bin", type: "file", storageUrl: null }]],
  ])("refuses a project with %s before creating a repository", async (_case, files) => {
    projectFiles(files);

    const error = await failureOf(runJob());

    expect(mocks.createRepo).not.toHaveBeenCalled();
    expect(await storedError(error)).toBe("No files to export");
  });

  it("drops a second submit for the same project instead of failing the first", () => {
    const { config } = exportToGithub as unknown as { config: { singleton: unknown; concurrency?: unknown } };
    expect(config.singleton).toEqual({ key: "event.data.projectId", mode: "skip" });
    expect(config.concurrency).toBeUndefined();
  });

  it.each([
    ["a GitHub or network error", new Error("socket hang up")],
    ["an internal refusal", new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured")],
  ])("keeps %s out of the UI", async (_case, error) => {
    expect(await storedError(error, false)).toBeUndefined();
    expect(await storedError(error, true)).toBeUndefined();
  });
});

describe("exportToGithub onFailure", () => {
  it("marks the export failed", async () => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    const { onFailure } = (exportToGithub as unknown as { config: { onFailure: (ctx: unknown) => Promise<void> } }).config;

    await onFailure({
      error: new Error("Generic failure"),
      event: { data: { event: { data: { projectId: "p1" } } } },
      step: { run: (_name: string, fn: () => unknown) => fn() },
    });

    const [[ref, args]] = mocks.mutation.mock.calls;
    expect(getFunctionName(ref)).toBe("system:updateExportStatus");
    expect(args).toEqual({ internalKey: "test-key", projectId: "p1", status: "failed", error: undefined });
  });
});
