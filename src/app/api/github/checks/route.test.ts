import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  query: vi.fn(),
  checkRuns: vi.fn<(url: URL) => Response>(),
  statuses: vi.fn<(url: URL) => Response>(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({
    users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken },
  }),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: vi.fn(), query: mocks.query } }));

import { GITHUB_NOT_LINKED } from "@/features/projects/constants";
import { GITHUB_CHECKS_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";
import { POST } from "./route";

const githubError = (status: number, message = "GitHub error", headers: Record<string, string> = {}) =>
  Response.json({ message }, { status, headers });

const LINKED = { repo: "octocat/widgets", branch: "main", lastSyncedSha: "abc", lastSyncedAt: 1 };

const COMMIT = "/repos/octocat/widgets/commits/abc";
const checkRunsPage = (check_runs: object[]) => Response.json({ total_count: check_runs.length, check_runs });
// GitHub's combined status has a `url`, which makes Octokit page it differently.
const statusesPage = (statuses: object[], headers: Record<string, string> = {}) =>
  Response.json({ state: "success", statuses, total_count: 101, url: `https://api.github.com${COMMIT}/status` }, { headers });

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
    mocks.checkRuns.mockImplementation(() => checkRunsPage([]));
    mocks.statuses.mockImplementation(() => statusesPage([]));
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      const answer = { [`${COMMIT}/check-runs`]: mocks.checkRuns, [`${COMMIT}/status`]: mocks.statuses }[url.pathname];
      if (!answer) throw new Error(`Unexpected request: ${url}`);
      // Octokit reads the address, which a hand-made Response leaves empty.
      return Object.defineProperty(answer(url), "url", { value: input });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("answers for the commit last sent, from both kinds of checks", async () => {
    mocks.checkRuns.mockImplementation(() => checkRunsPage([
      { name: "test", status: "completed", conclusion: "failure", html_url: "https://github.com/octocat/widgets/runs/1" },
    ]));
    mocks.statuses.mockImplementation(() => statusesPage([{ context: "deploy", state: "success", target_url: null }]));

    const res = await ask();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      state: "failed",
      total: 2,
      failedCount: 1,
      failed: [{ name: "test", url: "https://github.com/octocat/widgets/runs/1" }],
    });
  });

  it("answers for the commit it is asked about, and takes nothing else for one", async () => {
    const sha = "a".repeat(40);
    const asked = vi.fn(() => { throw new Error("stop"); });
    vi.stubGlobal("fetch", asked);
    await ask({ projectId: "p1", sha }).catch(() => {});
    expect(JSON.stringify(asked.mock.calls)).toContain(`/commits/${sha}/`);
    expect((await ask({ projectId: "p1", sha: "main/../../x" })).status).toBe(400);
  });

  it("reads every page of commit statuses, so a late failure counts", async () => {
    mocks.statuses.mockImplementation((url) => url.searchParams.get("page") === "2"
      ? statusesPage([{ context: "last", state: "failure", target_url: null }])
      : statusesPage(
          Array.from({ length: 100 }, (_, i) => ({ context: `${i}`, state: "success", target_url: null })),
          { link: `<https://api.github.com${COMMIT}/status?per_page=100&page=2>; rel="next"` }
        ));
    expect(await (await ask()).json()).toMatchObject({
      state: "failed", total: 101, failedCount: 1, failed: [{ name: "last" }],
    });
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
    expect(mocks.checkRuns).not.toHaveBeenCalled();
  });

  it("limits how often one user asks", async () => {
    for (let i = 0; i < GITHUB_CHECKS_RATE_LIMIT.limit; i++) await ask();
    const res = await ask();
    expect(res.status).toBe(429);
    expect(mocks.checkRuns).toHaveBeenCalledTimes(GITHUB_CHECKS_RATE_LIMIT.limit);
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
    mocks.statuses.mockReturnValue(error);
    const res = await ask();
    expect(res.status).toBe(status);
    expect((await res.json()).error).toContain(message);
  });
});
