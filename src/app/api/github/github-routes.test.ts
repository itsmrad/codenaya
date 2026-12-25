import { ClerkAPIResponseError } from "@clerk/nextjs/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  createProject: vi.fn(),
  query: vi.fn(),
  inngestSend: vi.fn(),
  after: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({
    users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken },
  }),
}));
vi.mock("@/lib/convex-client", () => ({
  convex: { mutation: mocks.createProject, query: mocks.query },
}));
vi.mock("@/inngest/client", () => ({
  inngest: { send: mocks.inngestSend },
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: mocks.after,
}));

import { GET as importGET, POST as importPOST } from "./import/route";
import { POST as exportPOST } from "./export/route";
import { POST as pushPOST } from "./push/route";
import { GITHUB_NOT_LINKED } from "@/features/projects/constants";
import {
  GITHUB_IMPORT_RATE_LIMIT,
  checkRateLimit,
  resetRateLimits,
} from "@/lib/rate-limit";

beforeEach(() => {
  resetRateLimits();
});

const post = (body: unknown) =>
  new Request("http://localhost/api/github", {
    method: "POST",
    body: JSON.stringify(body),
  });

const CREATED = { projectId: "p1", dispatchCheckId: "check_1" };

const cancelledChecks = () =>
  mocks.createProject.mock.calls.flatMap(([, args]) => args.dispatchCheckId ?? []);

/** Runs what the route left for after the response. */
const finishAfterResponse = () => Promise.all(mocks.after.mock.calls.map(([task]) => task()));

const LINKED = {
  repo: "octocat/widgets",
  branch: "main",
  lastSyncedSha: "abc",
  lastSyncedAt: 1,
};

const routes = [
  {
    name: "import",
    call: () => importPOST(post({ url: "https://github.com/acme/widgets" })),
  },
  {
    name: "export",
    call: () => exportPOST(post({ projectId: "p1", repoName: "widgets" })),
  },
  {
    name: "push",
    call: () => pushPOST(post({ projectId: "p1" })),
    githubSync: LINKED,
  },
];

describe.each(routes)("POST /api/github/$name", ({ call, githubSync }) => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    // `has` reports no plans: users without a "pro" plan must still be allowed.
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.createProject.mockResolvedValue(CREATED);
    // Export checks the caller owns the project (#208).
    mocks.query.mockResolvedValue({ _id: "p1", ownerId: "user_1", githubSync });
    mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] });
    // The import route checks GitHub for public repos (#364): private by default.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  });

  it("returns 401 when signed out", async () => {
    mocks.auth.mockResolvedValue({ userId: null, has: () => false });

    const res = await call();

    expect(res.status).toBe(401);
  });

  it("starts the job for a linked GitHub account without a pro plan", async () => {
    mocks.getUserOauthAccessToken.mockResolvedValue({
      data: [{ token: "gho_test" }],
    });

    const res = await call();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, eventId: "evt_1" });
    // Inngest stores event payloads: the job resolves the token itself (#211).
    const [{ data }] = mocks.inngestSend.mock.calls[0];
    expect(data).toMatchObject({ projectId: "p1", userId: "user_1" });
    expect(data).not.toHaveProperty("githubToken");
    expect(data).not.toHaveProperty("internalKey");
    expect(JSON.stringify(data)).not.toMatch(/gho_test|test-key/);
  });

  it("returns GITHUB_NOT_LINKED when no GitHub account is linked", async () => {
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [] });

    const res = await call();

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: GITHUB_NOT_LINKED });
    expect(mocks.inngestSend).not.toHaveBeenCalled();
  });
});

describe("a GitHub link Clerk can't use", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  });

  const refusal = (status: number) =>
    new ClerkAPIResponseError("refused", { status, data: [{ code: "any", message: "any" }] });

  it("asks to connect GitHub again instead of failing", async () => {
    mocks.getUserOauthAccessToken.mockRejectedValue(refusal(422));
    const res = await importPOST(post({ url: "https://github.com/acme/widgets" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: GITHUB_NOT_LINKED });
  });

  it("does not blame the link for an outage", async () => {
    mocks.getUserOauthAccessToken.mockRejectedValue(refusal(500));
    await expect(importPOST(post({ url: "https://github.com/acme/widgets" }))).rejects.toThrow("refused");
  });
});

describe("GitHub sync link (#343)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
  });

  it("never exports a linked project to a new repo", async () => {
    mocks.query.mockResolvedValue({ _id: "p1", ownerId: "user_1", githubSync: LINKED });

    const res = await exportPOST(post({ projectId: "p1", repoName: "widgets" }));

    expect(res.status).toBe(409);
    expect(mocks.inngestSend).not.toHaveBeenCalled();
  });

  it("refuses to push a project that was never exported", async () => {
    mocks.query.mockResolvedValue({ _id: "p1", ownerId: "user_1" });

    const res = await pushPOST(post({ projectId: "p1" }));

    expect(res.status).toBe(400);
    expect(mocks.inngestSend).not.toHaveBeenCalled();
  });
});

describe("POST /api/github/import without a linked GitHub account (#364)", () => {
  const importRepo = () =>
    importPOST(post({ url: "https://github.com/octocat/Hello-World" }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [] });
    mocks.createProject.mockResolvedValue(CREATED);
    mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] });
  });

  it("imports a public repo", async () => {
    const fetchMock = vi.fn(async () => Response.json({ private: false }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await importRepo();

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.github.com/repos/octocat/Hello-World",
      expect.anything()
    );
    expect(mocks.inngestSend.mock.calls[0][0].data).toMatchObject({
      owner: "octocat",
      repo: "Hello-World",
      userId: "user_1",
    });
  });

  it("imports a URL that points inside the repo as owner/repo (#231)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ private: false })));

    const res = await importPOST(
      post({ url: "https://github.com/octocat/Hello-World/tree/main/docs?x=1#top" })
    );

    expect(res.status).toBe(200);
    expect(mocks.inngestSend.mock.calls[0][0].data).toMatchObject({
      owner: "octocat",
      repo: "Hello-World",
    });
  });

  it.each(["github.com/octocat/Hello-World", "octocat/Hello-World"])("imports %j", async (url) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ private: false })));

    const res = await importPOST(post({ url }));

    expect(res.status).toBe(200);
    expect(mocks.inngestSend.mock.calls[0][0].data).toMatchObject({
      owner: "octocat",
      repo: "Hello-World",
    });
  });

  it.each([
    ["private", () => Response.json({ private: true })],
    ["missing", () => new Response("", { status: 404 })],
  ])("asks to connect GitHub for a %s repo", async (_, respond) => {
    vi.stubGlobal("fetch", vi.fn(async () => respond()));

    const res = await importRepo();

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      code: GITHUB_NOT_LINKED,
      error: expect.stringMatching(/private/),
    });
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(mocks.inngestSend).not.toHaveBeenCalled();
  });

  it("answers 429 past the per-user rate limit without creating a project (#242)", async () => {
    for (let i = 0; i < GITHUB_IMPORT_RATE_LIMIT.limit; i++) {
      checkRateLimit("user_1", GITHUB_IMPORT_RATE_LIMIT);
    }

    const res = await importRepo();

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(mocks.createProject).not.toHaveBeenCalled();
  });
});

describe("POST /api/github/import with a non-GitHub URL (#235)", () => {
  it("answers 400 without creating a project", async () => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });

    const res = await importPOST(post({ url: "https://gitlab.com/acme/widgets" }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid GitHub URL" });
    expect(mocks.createProject).not.toHaveBeenCalled();
  });

  it.each([
    { url: "github.com.evil.com/a/b" },
    { url: "github.com/acme" },
    { url: "" },
    { url: 1 },
    {},
  ])("answers 400 for %j", async (body) => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });

    const res = await importPOST(post(body));

    expect(res.status).toBe(400);
    expect(mocks.createProject).not.toHaveBeenCalled();
    expect(mocks.inngestSend).not.toHaveBeenCalled();
  });

  it("rejects a github.com path smuggled into another URL (#231)", async () => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });

    const res = await importPOST(
      post({ url: "https://evil.com/?next=https://github.com/acme/widgets" })
    );

    expect(res.status).toBe(400);
    expect(mocks.createProject).not.toHaveBeenCalled();
  });
});

describe("POST /api/github/import when the job can't be started", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
    mocks.createProject.mockImplementation(async (_fn, args) =>
      args.name ? CREATED : { started: false },
    );
    mocks.inngestSend.mockRejectedValue(new Error("unreachable"));
  });

  it("marks the new project's import failed instead of leaving it importing", async () => {
    const res = await importPOST(post({ url: "https://github.com/acme/widgets" }));

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ code: "dispatch_failed", projectId: "p1" });
    expect(mocks.createProject.mock.calls.at(-1)?.[1]).toMatchObject({
      projectId: "p1",
    });
    expect(mocks.createProject.mock.calls.at(-1)?.[1]).not.toHaveProperty("name");
  });
});

describe("POST /api/github/import when Inngest accepts the event but the reply is lost", () => {
  const importRepo = () =>
    importPOST(post({ url: "https://github.com/acme/widgets" }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
    mocks.inngestSend.mockRejectedValue(new Error("reply lost"));
    mocks.createProject.mockImplementation(async (_fn, args) =>
      args.name ? CREATED : { started: false },
    );
  });

  it("returns success when the job already completed", async () => {
    mocks.createProject.mockImplementation(async (_fn, args) =>
      args.name ? CREATED : { started: true },
    );

    const res = await importRepo();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ success: true, projectId: "p1" });
    expect(mocks.createProject.mock.calls.at(-1)?.[1]).not.toMatchObject({ status: "failed" });
  });

  it("returns success when the project already has files", async () => {
    mocks.createProject.mockImplementation(async (_fn, args) =>
      args.name ? CREATED : { started: true },
    );

    const res = await importRepo();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ success: true, projectId: "p1" });
    expect(mocks.createProject.mock.calls.at(-1)?.[1]).not.toMatchObject({ status: "failed" });
  });

  it("still fails the project with 502 when nothing started", async () => {
    const res = await importRepo();

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({
      code: "dispatch_failed",
      projectId: "p1",
    });
  });

  it("still returns 502 when send and settle both throw", async () => {
    mocks.createProject.mockImplementation(async (_fn, args) => {
      if (args.name) return CREATED;
      throw new Error("convex unreachable");
    });

    const res = await importRepo();
    await finishAfterResponse();

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({
      code: "dispatch_failed",
      projectId: "p1",
    });
    // The check is all that ends this project if Inngest never got the event.
    expect(cancelledChecks()).toEqual([]);
  });

  it("cancels the stuck-import check only once the import is known to have started", async () => {
    await importRepo();
    await finishAfterResponse();
    expect(cancelledChecks()).toEqual([]);

    mocks.createProject.mockImplementation(async (_fn, args) =>
      args.name ? CREATED : { started: true },
    );
    await importRepo();
    await finishAfterResponse();
    expect(cancelledChecks()).toEqual(["check_1"]);
  });

  it("cancels the stuck-import check when Inngest accepts the event", async () => {
    mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] });

    expect((await importRepo()).status).toBe(200);
    await finishAfterResponse();
    expect(cancelledChecks()).toEqual(["check_1"]);
  });

  it.each([
    ["Inngest accepted the event", () => mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] })],
    ["the job already started", () => mocks.inngestSend.mockRejectedValue(new Error("reply lost"))],
  ])("answers without waiting for a hanging cancel when %s", async (_case, arrange) => {
    arrange();
    mocks.createProject.mockImplementation(async (_fn, args) => {
      if (args.name) return CREATED;
      return args.dispatchCheckId ? new Promise(() => {}) : { started: true };
    });

    const res = await importRepo();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ success: true, projectId: "p1" });
  }, 1_000);

  it("gives the job the check's id, so the job can cancel it", async () => {
    mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] });

    await importRepo();

    expect(mocks.inngestSend.mock.calls[0][0].data).toMatchObject({ dispatchCheckId: "check_1" });
  });

  it("still succeeds when the accepted import's check cannot be cancelled", async () => {
    mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] });
    mocks.createProject.mockImplementation(async (_fn, args) => {
      if (args.name) return CREATED;
      throw new Error("convex unreachable");
    });

    const res = await importRepo();
    await finishAfterResponse();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ success: true, projectId: "p1" });
  });

  it("sends the same event id for the same project", async () => {
    mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] });
    mocks.createProject.mockResolvedValue(CREATED);

    await importRepo();
    await importRepo();

    const firstId = mocks.inngestSend.mock.calls[0]?.[0]?.id;
    const secondId = mocks.inngestSend.mock.calls[1]?.[0]?.id;
    expect(firstId).toEqual(expect.stringContaining("p1"));
    expect(secondId).toBe(firstId);
  });
});

describe("POST /api/github/import with a branch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
    mocks.createProject.mockResolvedValue(CREATED);
    mocks.inngestSend.mockResolvedValue({ ids: ["evt_1"] });
  });

  it("without a branch, does not look the branch up", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await importPOST(post({ url: "https://github.com/acme/widgets" }));

    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.inngestSend.mock.calls[0][0].data.branch).toBeUndefined();
  });

  it("rejects a branch name that is not a GitHub branch", async () => {
    const res = await importPOST(post({ url: "https://github.com/acme/widgets", branch: "feat/../x" }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid branch name" });
    expect(mocks.createProject).not.toHaveBeenCalled();
  });

  it("answers 404 when the branch is gone, without creating a project", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));

    const res = await importPOST(post({ url: "https://github.com/acme/widgets", branch: "gone" }));

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      error: expect.stringMatching(/branch is gone/),
    });
    expect(mocks.createProject).not.toHaveBeenCalled();
  });

  it("puts a slash branch on the event after checking it encoded", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await importPOST(
      post({ url: "https://github.com/acme/widgets", branch: "feat/x" }),
    );

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.github.com/repos/acme/widgets/branches/feat%2Fx",
      expect.anything(),
    );
    expect(mocks.inngestSend.mock.calls[0][0].data).toMatchObject({
      owner: "acme",
      repo: "widgets",
      branch: "feat/x",
    });
  });
});

describe("GET /api/github/import", () => {
  const getBranches = (url = "https://github.com/octocat/Hello-World") =>
    importGET(new Request(`http://localhost/api/github/import?url=${encodeURIComponent(url)}`));

  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [] });
  });

  it("returns 401 when signed out", async () => {
    mocks.auth.mockResolvedValue({ userId: null, has: () => false });
    expect((await getBranches()).status).toBe(401);
  });

  it("lists branches for a public repo and preselects the default", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "https://api.github.com/repos/octocat/Hello-World") {
          return Response.json({ private: false, default_branch: "main" });
        }
        if (String(url).includes("/branches?")) {
          return Response.json([{ name: "main" }, { name: "dev" }]);
        }
        return new Response("", { status: 404 });
      }),
    );

    const res = await getBranches();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      defaultBranch: "main",
      branches: ["main", "dev"],
      truncated: false,
    });
  });
});
