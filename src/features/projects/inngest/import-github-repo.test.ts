import { gzipSync } from "node:zlib";
import { Header } from "tar";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUserOauthAccessToken: vi.fn(),
  mutation: vi.fn(),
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
// Expose the job handler directly, with its config for `onFailure`; steps run inline.
vi.mock("@/inngest/client", () => ({
  inngest: {
    createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }),
  },
}));

import { importGithubRepo } from "./import-github-repo";
import { MAX_IMPORT_BYTES } from "../server/github-archive";

type Entry = { path: string; body?: string; type?: "File" | "Directory"; size?: number };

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

const runJob = () =>
  (importGithubRepo as unknown as (ctx: unknown) => Promise<unknown>)({
    event: {
      data: { owner: "octocat", repo: "Hello-World", projectId: "p1", userId: "user_1" },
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

  it("fails the step when a binary can't be stored, so the retry re-imports from clean", async () => {
    fetchMock.mockImplementation(async (input: string | Request) =>
      input instanceof Request
        ? new Response("no", { status: 400 })
        : new Response(tarball([{ path: "logo.png", body: "\x89PNG\x00\x00\x01" }]))
    );
    mocks.mutation.mockImplementation(async (_fn, args) =>
      args.name ? `id:${args.name}` : args.projectId ? { deleted: 0, done: true } : "https://upload.example/"
    );

    await expect(runJob()).rejects.toThrow("400");
    expect(completed()).toBeUndefined();
  });

  it("fails a missing repository at once, naming it", async () => {
    fetchMock.mockResolvedValue(new Response("Not Found", { status: 404 }));

    await expect(runJob()).rejects.toMatchObject({
      name: "NonRetriableError",
      message: expect.stringContaining("Couldn't find octocat/Hello-World on GitHub."),
    });
  });

  it.each([
    ["one of ours", Object.assign(new Error("Too big to import"), { name: "NonRetriableError" }), "Too big to import"],
    ["anything else", new Error("socket hang up"), undefined],
  ])("stores the reason the import failed when it is %s", async (_case, error, stored) => {
    const { onFailure } = (importGithubRepo as unknown as { config: { onFailure: (ctx: unknown) => Promise<void> } }).config;

    await onFailure({
      error,
      event: { data: { event: { data: { projectId: "p1" } } } },
      step: { run: (_name: string, fn: () => unknown) => fn() },
    });

    expect(mocks.mutation.mock.calls[0][1]).toEqual({ internalKey: "test-key", projectId: "p1", status: "failed", error: stored });
  });

  it("fails the step when a batch write fails, so the retry re-imports from clean", async () => {
    mocks.mutation.mockImplementation(async (_fn, args) => {
      if (args.files) throw new Error("transient");
      return args.name ? `id:${args.name}` : { deleted: 0, done: true };
    });

    await expect(runJob()).rejects.toThrow("transient");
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
});
