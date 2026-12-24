import { gzipSync } from "node:zlib";
import { Header } from "tar";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUserOauthAccessToken: vi.fn(),
  mutation: vi.fn(),
  startNextQueued: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  clerkClient: async () => ({
    users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken },
  }),
}));
vi.mock("@/lib/convex-client", () => ({
  convex: {
    // getOwnedProject: the user owns the project.
    query: vi.fn(async () => ({ _id: "p1", ownerId: "user_1" })),
    mutation: mocks.mutation,
  },
}));
vi.mock("@/features/conversations/server/start-queued", () => ({ startNextQueued: mocks.startNextQueued }));
// Expose the job handler directly, with its config for `onFailure`; steps run inline.
vi.mock("@/inngest/client", () => ({
  inngest: {
    createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }),
  },
}));

import { NonRetriableError } from "inngest";

import { convex } from "@/lib/convex-client";
import { IMPORT_DISPATCH_FAILED } from "../constants";
import { importGithubRepo } from "./import-github-repo";
import { asOnFailureReceives } from "./sdk-error.test-utils";
import { MAX_IMPORT_BYTES } from "../server/github-archive";
import { userError } from "../server/user-error";

type Entry = { path: string; body?: string | Buffer; type?: "File" | "Directory"; size?: number };

// A gzipped tarball shaped like GitHub's: everything under "<owner>-<repo>-<sha>/".
// `size` overrides the header size, to claim a big file without writing one.
function tarball(entries: Entry[]) {
  const blocks = entries.flatMap(({ path, body = "", type = "File", size }) => {
    const data = Buffer.from(body);
    const header = new Header({
      path: path.startsWith("../") ? path : `octocat-Hello-World-abc123/${path}`,
      type,
      size: size ?? data.length,
      mode: 0o644,
      mtime: new Date(0),
    });
    header.encode();
    const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512);
    data.copy(padded);
    return [header.block!, padded];
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

const fetchMock = vi.fn();

const runJob = (data = {}) =>
  (importGithubRepo as unknown as (ctx: unknown) => Promise<unknown>)({
    event: {
      data: { owner: "octocat", repo: "Hello-World", projectId: "p1", userId: "user_1", ...data },
    },
    step: { run: (_name: string, fn: () => unknown) => fn() },
  });

// Flattens `createFiles` batches so each file reads like a single create.
const created = (name: string) =>
  mocks.mutation.mock.calls
    .flatMap(([fn, args]) =>
      args.files ? args.files.map((file: object) => [fn, { ...args, ...file }]) : [[fn, args]]
    )
    .filter(([, args]) => args.name === name);

const completed = () => mocks.mutation.mock.calls.find(([, args]) => args.status === "completed")?.[1];

const batches = () => mocks.mutation.mock.calls.filter(([, args]) => args.files).map(([, args]) => args);

describe("importGithubRepo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    vi.stubGlobal("fetch", fetchMock);
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [] });
    mocks.startNextQueued.mockResolvedValue(undefined);
    vi.mocked(convex.query).mockImplementation(async () => ({ _id: "p1", ownerId: "user_1" }));
    // File writes return an id; `system.cleanup` (no name) reports it is done.
    mocks.mutation.mockImplementation(async (_fn, args) =>
      args.name ? `id:${args.name}` : { deleted: 0, done: true }
    );
    fetchMock.mockImplementation(
      async () =>
        new Response(
          tarball([
            { path: "", type: "Directory" },
            { path: "src/", type: "Directory" },
            { path: "README.md", body: "# hi" },
            { path: "src/index.ts", body: "export {};" },
          ])
        )
    );
  });

  it("starts what was sent during the import, once the project is marked imported (ADR 0020)", async () => {
    mocks.startNextQueued.mockImplementation(async () => expect(completed()).toBeDefined());
    await expect(runJob()).resolves.toEqual({ success: true, projectId: "p1" });
    expect(mocks.startNextQueued).toHaveBeenCalledExactlyOnceWith({
      internalKey: "test-key", projectId: "p1", step: expect.anything(),
    });
  });

  it("stays imported when that message can't be started", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    mocks.startNextQueued.mockRejectedValue(new Error("convex unreachable"));
    await expect(runJob()).resolves.toEqual({ success: true, projectId: "p1" });
  });

  it("starts nothing when the import fails", async () => {
    fetchMock.mockResolvedValue(new Response("Not Found", { status: 404 }));
    await expect(runJob()).rejects.toThrow();
    expect(mocks.startNextQueued).not.toHaveBeenCalled();
  });

  it("persists names-only inspection and never imports real dotenv files (#310)", async () => {
    fetchMock.mockResolvedValueOnce(new Response(tarball([
      { path: ".bolt/", type: "Directory" },
      { path: "src/main.ts", body: "import.meta.env.VITE_SUPABASE_URL; process.env.API_KEY" },
      { path: ".env.example", body: "VITE_SUPABASE_URL=fake-example-url" },
      { path: ".env", body: "DO_NOT_IMPORT=fake-private-value" },
      { path: ".env.local", body: "DO_NOT_IMPORT=fake-private-value" },
    ])));
    await runJob();
    expect(created(".env")).toEqual([]);
    expect(created(".env.local")).toEqual([]);
    expect(created(".env.example")).toHaveLength(1);
    expect(mocks.mutation.mock.calls.find(([, args]) => args.status === "completed")?.[1]).toMatchObject({
      importInfo: { source: "other-builder", envVarNames: ["API_KEY", "VITE_SUPABASE_URL"] },
    });
  });

  it("imports a chosen branch from an encoded tarball URL", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("/branches/")) return new Response("", { status: 200 });
      return new Response(
        tarball([
          { path: "", type: "Directory" },
          { path: "README.md", body: "# hi" },
        ]),
      );
    });

    await expect(runJob({ branch: "feat/x" })).resolves.toMatchObject({ success: true });

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://api.github.com/repos/octocat/Hello-World/branches/feat%2Fx",
      "https://api.github.com/repos/octocat/Hello-World/tarball/feat%2Fx",
    ]);
  });

  it("fails with a clear message when the chosen branch is gone", async () => {
    fetchMock.mockResolvedValue(new Response("Not Found", { status: 404 }));

    await expect(runJob({ branch: "gone" })).rejects.toMatchObject({
      name: "NonRetriableError",
      message: expect.stringContaining("That branch is gone from octocat/Hello-World."),
    });
    expect(created("README.md")).toEqual([]);
  });

  it("says to reconnect when GitHub refuses the saved sign-in", async () => {
    fetchMock.mockResolvedValue(new Response("Bad credentials", { status: 401 }));

    await expect(runJob()).rejects.toMatchObject({
      name: "NonRetriableError",
      message: expect.stringContaining("Reconnect GitHub in your account settings"),
    });
  });

  it("imports a public repo from one unauthenticated archive request (#364)", async () => {
    await expect(runJob()).resolves.toMatchObject({ success: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.github.com/repos/octocat/Hello-World/tarball");
    expect(init.headers).not.toHaveProperty("Authorization");
    expect(created("src")[0][1]).toMatchObject({ parentId: undefined });
    expect(created("README.md")[0][1]).toMatchObject({ content: "# hi", parentId: undefined });
    expect(created("index.ts")[0][1]).toMatchObject({ content: "export {};", parentId: "id:src" });
  });

  it("creates a parent folder before a child listed ahead of it", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        tarball([
          { path: "src/ui/", type: "Directory" },
          { path: "src/", type: "Directory" },
          { path: "src/ui/button.ts", body: "export {};" },
        ])
      )
    );

    await runJob();

    expect(created("src")[0][1]).toMatchObject({ parentId: undefined });
    expect(created("ui")[0][1]).toMatchObject({ parentId: "id:src" });
    expect(created("button.ts")[0][1]).toMatchObject({ parentId: "id:ui" });
  });

  it("writes a folder's text files in one createFiles call (#411)", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        tarball([
          { path: "src/", type: "Directory" },
          { path: "src/a.ts", body: "a" },
          { path: "src/b.ts", body: "b" },
        ])
      )
    );

    await runJob();

    expect(batches()).toEqual([
      expect.objectContaining({
        parentId: "id:src",
        files: [
          { name: "a.ts", content: "a" },
          { name: "b.ts", content: "b" },
        ],
      }),
    ]);
  });

  it.each([
    { cap: "file count", count: 101, size: 1 },
    { cap: "bytes", count: 5, size: 850 * 1024 },
  ])("splits a folder's batch at the $cap cap", async ({ count, size }) => {
    const files = Array.from({ length: count }, (_, i) => ({ path: `f${i}`, body: "x".repeat(size) }));
    fetchMock.mockResolvedValue(new Response(tarball(files)));

    await runJob();

    expect(batches().map((batch) => batch.files.length)).toEqual([count - 1, 1]);
  });

  it("skips a text file over the document size cap and imports the rest", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        tarball([
          { path: "big.json", body: "x".repeat(901 * 1024) },
          { path: "README.md", body: "# hi" },
        ])
      )
    );

    await expect(runJob()).resolves.toMatchObject({ success: true });

    expect(created("big.json")).toHaveLength(0);
    expect(created("README.md")).toHaveLength(1);
    expect(completed()?.importInfo).toMatchObject({ skippedFiles: ["big.json"], skippedCount: 1 });
  });

  it("lists only the first skipped files and counts them all", async () => {
    const body = "x".repeat(901 * 1024);
    fetchMock.mockResolvedValue(
      new Response(tarball(Array.from({ length: 51 }, (_, i) => ({ path: `big${i}`, body }))))
    );

    await runJob();

    expect(completed()?.importInfo.skippedFiles).toHaveLength(50);
    expect(completed()?.importInfo.skippedCount).toBe(51);
  }, 30_000);

  const png = "\x89PNG\x00\x00\x01";
  const binaryArchive = (paths = ["logo.png"]) =>
    new Response(tarball([...paths.map((path) => ({ path, body: png })), { path: "README.md", body: "# hi" }]));

  const stubBinaryUpload = (
    upload: (attempt: number) => Response | Promise<Response>,
    paths?: string[],
  ) => {
    let attempts = 0;
    fetchMock.mockImplementation(async (input: string | Request) =>
      input instanceof Request ? upload(++attempts) : binaryArchive(paths)
    );
    mocks.mutation.mockImplementation(async (_fn, args) =>
      args.name ? `id:${args.name}` : args.projectId ? { deleted: 0, done: true } : "https://upload.example/"
    );
    return () => attempts;
  };

  const settleJob = async () => {
    let outcome: { value?: unknown; error?: unknown } | undefined;
    const pending = runJob().then(
      (value) => { outcome = { value }; },
      (error) => { outcome = { error }; },
    );
    for (let i = 0; i < 600 && !outcome; i++) await vi.advanceTimersByTimeAsync(1_000);
    await pending;
    if (!outcome) throw new Error("import did not finish");
    return outcome;
  };

  it("stores a binary whose upload takes longer than ky's 10 s default", async () => {
    vi.useFakeTimers();
    try {
      stubBinaryUpload(async () => {
        await new Promise((resolve) => setTimeout(resolve, 11_000));
        return Response.json({ storageId: "storage_1" });
      });

      const pending = runJob();
      await vi.advanceTimersByTimeAsync(11_000);
      await expect(pending).resolves.toMatchObject({ success: true });
      expect(created("logo.png")[0][1]).toMatchObject({ storageId: "storage_1" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a failed binary upload without restarting the import", async () => {
    const attempts = stubBinaryUpload((attempt) =>
      attempt < 2 ? new Response("no", { status: 400 }) : Response.json({ storageId: "storage_1" })
    );

    await expect(runJob()).resolves.toMatchObject({ success: true });
    expect(attempts()).toBe(2);
    expect(created("logo.png")[0][1]).toMatchObject({ storageId: "storage_1" });
    expect(fetchMock.mock.calls.filter(([input]) => !(input instanceof Request))).toHaveLength(1);
  });

  it("skips a binary that still fails after retries, and names it", async () => {
    stubBinaryUpload(() => new Response("no", { status: 400 }));

    await expect(runJob()).resolves.toMatchObject({ success: true });
    expect(created("logo.png")).toHaveLength(0);
    expect(created("README.md")).toHaveLength(1);
    expect(completed()?.importInfo).toMatchObject({ skippedFiles: ["logo.png"], skippedCount: 1 });
  });

  it("skips one stuck binary and still imports the rest", async () => {
    vi.useFakeTimers();
    try {
      stubBinaryUpload(() => new Promise(() => {}));
      const outcome = await settleJob();
      expect(outcome.error).toBeUndefined();
      expect(outcome.value).toMatchObject({ success: true });
      expect(created("logo.png")).toHaveLength(0);
      expect(created("README.md")).toHaveLength(1);
      expect(completed()?.importInfo).toMatchObject({ skippedFiles: ["logo.png"], skippedCount: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops the import when stuck binaries use up the upload budget", async () => {
    vi.useFakeTimers();
    try {
      stubBinaryUpload(() => new Promise(() => {}), ["a.png", "b.png", "c.png"]);
      const started = Date.now();
      const outcome = await settleJob();
      expect(Date.now() - started).toBeLessThan(300_000);
      expect(outcome.error).toMatchObject({
        message: expect.stringContaining("could not be stored in time"),
      });
      expect(completed()).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);

  it("fails a missing repository at once, naming it", async () => {
    fetchMock.mockResolvedValue(new Response("Not Found", { status: 404 }));

    await expect(runJob()).rejects.toMatchObject({
      name: "NonRetriableError",
      message: expect.stringContaining("Couldn't find octocat/Hello-World on GitHub."),
    });
  });

  const storedError = async (error: unknown, fromStep = true) => {
    const { onFailure } = (importGithubRepo as unknown as { config: { onFailure: (ctx: unknown) => Promise<void> } }).config;
    await onFailure({
      error: asOnFailureReceives(error, { fromStep }),
      event: { data: { event: { data: { projectId: "p1" } } } },
      step: { run: (_name: string, fn: () => unknown) => fn() },
    });
    return mocks.mutation.mock.calls.at(-1)?.[1].error;
  };

  it.each([
    ["a missing repository", userError("Couldn't find octocat/Hello-World on GitHub. Check the address, and that your GitHub account can read it."), "Couldn't find octocat/Hello-World on GitHub. Check the address, and that your GitHub account can read it."],
    ["an oversized repository", userError("Repositories over 5000 files or 100 MB can't be imported"), "Repositories over 5000 files or 100 MB can't be imported"],
  ])("stores the reason the import failed for %s", async (_case, error, stored) => {
    expect(await storedError(error, false)).toBe(stored);
    expect(await storedError(error, true)).toBe(stored);
  });

  it.each([
    ["missing config", new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured")],
    ["a GitHub download error", new Error("GitHub archive download failed: 403")],
    ["a network error", new Error("socket hang up")],
  ])("keeps %s out of the UI", async (_case, error) => {
    expect(await storedError(error, false)).toBeUndefined();
    expect(await storedError(error, true)).toBeUndefined();
  });

  it("fails the step when a batch write fails, so the retry re-imports from clean", async () => {
    mocks.mutation.mockImplementation(async (_fn, args) => {
      if (args.files) throw new Error("transient");
      return args.name ? `id:${args.name}` : { deleted: 0, done: true };
    });

    await expect(runJob()).rejects.toThrow("transient");
  });

  it("stores a non-UTF-8 file as binary instead of replacing invalid bytes", async () => {
    fetchMock.mockImplementation(async (input: string | Request) =>
      input instanceof Request
        ? Response.json({ storageId: "storage_1" })
        : new Response(tarball([{ path: "notes.txt", body: Buffer.from([0x63, 0x61, 0x66, 0xe9]) }]))
    );
    mocks.mutation.mockImplementation(async (_fn, args) =>
      args.name ? `id:${args.name}` : args.projectId ? { deleted: 0, done: true } : "https://upload.example/"
    );

    await runJob();

    expect(created("notes.txt")[0][1]).toMatchObject({ storageId: "storage_1" });
    expect(created("notes.txt")[0][1]).not.toHaveProperty("content");
  });

  it("uploads a binary file to storage instead of writing it as text", async () => {
    // ky posts a Request object; the archive download passes a URL string.
    fetchMock.mockImplementation(async (input: string | Request) =>
      input instanceof Request
        ? Response.json({ storageId: "storage_1" })
        : new Response(tarball([{ path: "logo.png", body: "\x89PNG\x00\x00\x01" }]))
    );
    mocks.mutation.mockImplementation(async (_fn, args) =>
      args.name ? `id:${args.name}` : args.projectId ? { deleted: 0, done: true } : "https://upload.example/"
    );

    await runJob();

    expect(created("logo.png")[0][1]).toMatchObject({ storageId: "storage_1" });
    expect(created("logo.png")[0][1]).not.toHaveProperty("content");
  });

  it("stops after the download when the project is gone, without writing files", async () => {
    vi.mocked(convex.query).mockImplementation(async (fn, _args?) =>
      getFunctionName(fn).endsWith("getProjectById") ? null : { _id: "p1", ownerId: "user_1" }
    );

    await expect(runJob()).resolves.toEqual({ success: false, projectId: "p1" });
    expect(created("README.md")).toEqual([]);
    expect(mocks.mutation.mock.calls.some(([, args]) => args.files || args.name)).toBe(false);
  });

  it("clears the previous import in batches before writing", async () => {
    mocks.mutation
      .mockResolvedValueOnce({ deleted: 100, done: false })
      .mockResolvedValueOnce({ deleted: 3, done: true });

    await runJob();

    const firstWrite = mocks.mutation.mock.calls.findIndex(([, args]) => args.name);
    expect(firstWrite).toBe(2);
  });

  it("uses the linked account's token", async () => {
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });

    await runJob();

    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      Authorization: "Bearer gho_test",
    });
  });

  it("rejects a repo over the size cap before reading it", async () => {
    fetchMock.mockResolvedValue(
      new Response(tarball([{ path: "huge.bin", size: MAX_IMPORT_BYTES + 1 }]))
    );

    await expect(runJob()).rejects.toThrow("can't be imported");
    expect(created("huge.bin")).toHaveLength(0);
  });

  it("rejects a repo over the file count cap", async () => {
    const files = Array.from({ length: 5001 }, (_, i) => ({ path: `f${i}`, body: "x" }));
    fetchMock.mockResolvedValue(new Response(tarball(files)));

    await expect(runJob()).rejects.toThrow("can't be imported");
    expect(created("f0")).toHaveLength(0);
    // Parsing 5000 entries takes a few seconds under the full parallel suite.
  }, 30_000);

  it("rejects path traversal entries", async () => {
    fetchMock.mockResolvedValue(
      new Response(tarball([{ path: "../passwd", body: "root" }]))
    );

    await expect(runJob()).rejects.toThrow(
      expect.objectContaining({ name: "NonRetriableError", message: expect.stringMatching("Unsafe path") })
    );
    expect(created("passwd")).toHaveLength(0);
  });

  it("fails cleanly when the archive can't be downloaded", async () => {
    fetchMock.mockResolvedValue(new Response("rate limited", { status: 403 }));

    await expect(runJob()).rejects.toThrow("GitHub archive download failed: 403");
  });

  it("writes nothing when the dispatch already marked the import failed", async () => {
    vi.mocked(convex.query).mockResolvedValue({
      _id: "p1",
      ownerId: "user_1",
      importStatus: "failed",
      importError: IMPORT_DISPATCH_FAILED,
    });

    await runJob();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.mutation).not.toHaveBeenCalled();
    expect(created("README.md")).toEqual([]);
    expect(created("index.ts")).toEqual([]);
    expect(mocks.mutation.mock.calls.some(([, args]) => args.status)).toBe(false);
    expect(mocks.mutation.mock.calls.some(([, args]) => args.name || args.files)).toBe(false);
  });

  it("still imports when the project failed for a different reason", async () => {
    vi.mocked(convex.query).mockResolvedValue({
      _id: "p1",
      ownerId: "user_1",
      importStatus: "failed",
      importError: "Couldn't find octocat/Hello-World on GitHub.",
    });

    await expect(runJob()).resolves.toMatchObject({ success: true });
    expect(created("README.md")).toHaveLength(1);
  });

  it("writes nothing when dispatch is marked failed after the archive is read", async () => {
    vi.mocked(convex.query)
      .mockResolvedValueOnce({ _id: "p1", ownerId: "user_1", importStatus: "importing" })
      .mockResolvedValueOnce({ _id: "p1", ownerId: "user_1", importStatus: "importing" })
      .mockResolvedValue({
        _id: "p1",
        ownerId: "user_1",
        importStatus: "failed",
        importError: IMPORT_DISPATCH_FAILED,
      });

    await runJob();

    expect(fetchMock).toHaveBeenCalled();
    expect(created("README.md")).toEqual([]);
    expect(mocks.mutation.mock.calls.some(([, args]) => args.status === "completed")).toBe(false);
    expect(mocks.mutation.mock.calls.some(([, args]) => args.name || args.files)).toBe(false);
  });

  it("does not report success when the completed write is refused", async () => {
    vi.mocked(convex.query).mockResolvedValue({ _id: "p1", ownerId: "user_1", importStatus: "importing" });
    mocks.mutation.mockImplementation(async (_fn, args) => {
      if (args.status === "completed") return "refused";
      return args.name ? `id:${args.name}` : { deleted: 0, done: true };
    });

    await expect(runJob()).resolves.toMatchObject({ success: false, projectId: "p1" });
    expect(completed()).toBeDefined();
    expect(mocks.startNextQueued).not.toHaveBeenCalled();
  });

  it("reads nothing after the completed write, so a failed read cannot fail a finished import", async () => {
    vi.mocked(convex.query).mockImplementation(async () => {
      if (completed()) throw new Error("convex unreachable");
      return { _id: "p1", ownerId: "user_1", importStatus: "importing" };
    });

    await expect(runJob()).resolves.toMatchObject({ success: true, projectId: "p1" });
  });

  describe("when the route never cancelled the stuck-import check", () => {
    const importing = { _id: "p1", ownerId: "user_1", importStatus: "importing" };
    const withCheck = { dispatchCheckId: "check_1" };
    const cancels = () => mocks.mutation.mock.calls.filter(([, args]) => args.dispatchCheckId);

    // The check comes due right after the job's first look at the import status
    // (the read before that one is the GitHub token lookup).
    beforeEach(() => {
      let reads = 0;
      let pending = true;
      let fired = false;
      vi.mocked(convex.query).mockImplementation(async () => {
        const project = fired
          ? { ...importing, importStatus: "failed", importError: IMPORT_DISPATCH_FAILED }
          : importing;
        if (++reads >= 2 && pending) fired = true;
        return project;
      });
      mocks.mutation.mockImplementation(async (_fn, args) => {
        if (args.dispatchCheckId) {
          pending = false;
          return null;
        }
        if (args.status) return fired ? "refused" : null;
        return args.name ? `id:${args.name}` : { deleted: 0, done: true };
      });
    });

    it("finishes an import that is still downloading when the check comes due", async () => {
      await expect(runJob(withCheck)).resolves.toMatchObject({ success: true });
      expect(created("README.md")).toHaveLength(1);
      expect(cancels()).toEqual([
        [expect.anything(), { internalKey: "test-key", dispatchCheckId: "check_1" }],
      ]);
    });

    it("completes a repository that has no files", async () => {
      fetchMock.mockResolvedValue(new Response(tarball([{ path: "", type: "Directory" }])));

      await expect(runJob(withCheck)).resolves.toMatchObject({ success: true });
      expect(completed()).toBeDefined();
    });
  });

  it("still imports when the stuck-import check cannot be cancelled", async () => {
    vi.mocked(convex.query).mockResolvedValue({ _id: "p1", ownerId: "user_1", importStatus: "importing" });
    mocks.mutation.mockImplementation(async (_fn, args) => {
      if (args.dispatchCheckId) throw new Error("already completed");
      return args.name ? `id:${args.name}` : { deleted: 0, done: true };
    });

    await expect(runJob({ dispatchCheckId: "check_1" })).resolves.toMatchObject({ success: true });
    expect(created("README.md")).toHaveLength(1);
  });

  it("imports an event sent before events carried the check's id", async () => {
    vi.mocked(convex.query).mockResolvedValue({ _id: "p1", ownerId: "user_1", importStatus: "importing" });

    await expect(runJob()).resolves.toMatchObject({ success: true });
    expect(mocks.mutation.mock.calls.some(([, args]) => "dispatchCheckId" in args)).toBe(false);
  });
});
