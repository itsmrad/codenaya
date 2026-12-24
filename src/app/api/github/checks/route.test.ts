import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  query: vi.fn(),
  listForRef: vi.fn(),
  getCombinedStatusForRef: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({
    users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken },
  }),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: vi.fn(), query: mocks.query } }));
vi.mock("octokit", async (importOriginal) => ({
  RequestError: (await importOriginal<typeof import("octokit")>()).RequestError,
  Octokit: class {
    rest = {
      checks: { listForRef: mocks.listForRef },
      repos: { getCombinedStatusForRef: mocks.getCombinedStatusForRef },
    };
    paginate = (method: (options: object) => unknown, options: object) => method(options);
  },
}));

import { RequestError } from "octokit";
import { GITHUB_NOT_LINKED } from "@/features/projects/constants";
import { GITHUB_CHECKS_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";
import { POST } from "./route";

const githubError = (status: number, message = "GitHub error", headers: Record<string, string> = {}) =>
  new RequestError(message, status, {
    request: { method: "GET", url: "https://api.github.com", headers: {} },
    response: { status, url: "https://api.github.com", data: null, headers },
  });

const LINKED = { repo: "octocat/widgets", branch: "main", lastSyncedSha: "abc", lastSyncedAt: 1 };

const ask = (body: object = { projectId: "p1" }) =>
  POST(new Request("http://localhost/api/github/checks", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/github/checks", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimits();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
    mocks.query.mockResolvedValue({ _id: "p1", ownerId: "user_1", githubSync: LINKED });
    mocks.listForRef.mockResolvedValue([]);
    mocks.getCombinedStatusForRef.mockResolvedValue({ data: { statuses: [] } });
  });

  it("answers for the commit last sent, from both kinds of checks", async () => {
    mocks.listForRef.mockResolvedValue([
      { name: "test", status: "completed", conclusion: "failure", html_url: "https://github.com/octocat/widgets/runs/1" },
    ]);
    mocks.getCombinedStatusForRef.mockResolvedValue({
      data: { statuses: [{ context: "deploy", state: "success", target_url: null }] },
    });

    const res = await ask();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      state: "failed",
      total: 2,
      failedCount: 1,
      failed: [{ name: "test", url: "https://github.com/octocat/widgets/runs/1" }],
    });
    const commit = expect.objectContaining({ owner: "octocat", repo: "widgets", ref: "abc" });
    expect(mocks.listForRef).toHaveBeenCalledWith(commit);
    expect(mocks.getCombinedStatusForRef).toHaveBeenCalledWith(commit);
  });

  it("refuses signed-out callers, other people's projects, bad input and unlinked projects before asking GitHub", async () => {
    mocks.auth.mockResolvedValueOnce({ userId: null, has: () => false });
    expect((await ask()).status).toBe(401);
    expect((await ask({})).status).toBe(400);
    mocks.query.mockResolvedValueOnce(null);
    expect((await ask()).status).toBe(404);
    mocks.query.mockResolvedValueOnce({ _id: "p1", ownerId: "user_1" });
    expect((await ask()).status).toBe(400);
    mocks.getUserOauthAccessToken.mockResolvedValueOnce({ data: [] });
    const unlinked = await ask();
    expect(unlinked.status).toBe(400);
    expect(await unlinked.json()).toMatchObject({ code: GITHUB_NOT_LINKED });
    expect(mocks.listForRef).not.toHaveBeenCalled();
  });

  it("limits how often one user asks", async () => {
    for (let i = 0; i < GITHUB_CHECKS_RATE_LIMIT.limit; i++) await ask();
    const res = await ask();
    expect(res.status).toBe(429);
    expect(mocks.listForRef).toHaveBeenCalledTimes(GITHUB_CHECKS_RATE_LIMIT.limit);
  });

  it.each([
    ["a used-up rate limit", githubError(403, "API rate limit exceeded", { "x-ratelimit-remaining": "0" }), 429, "rate limit"],
    ["a secondary rate limit", githubError(403, "You have exceeded a secondary rate limit"), 429, "rate limit"],
    ["a missing permission", githubError(403, "Resource not accessible by integration"), 403, "didn't allow reading the checks"],
    ["a revoked sign-in", githubError(401), 400, "Reconnect GitHub"],
    ["a repository out of reach", githubError(404), 404, "Couldn't read octocat/widgets"],
    ["a commit GitHub no longer has", githubError(422, "No commit found for SHA: abc"), 404, "no longer on GitHub"],
    ["an outage", githubError(500), 502, "couldn't be reached"],
  ])("explains %s, even when only one of the two reads fails", async (_, error, status, message) => {
    mocks.getCombinedStatusForRef.mockRejectedValue(error);
    const res = await ask();
    expect(res.status).toBe(status);
    expect((await res.json()).error).toContain(message);
  });
});
