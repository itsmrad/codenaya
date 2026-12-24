import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  query: vi.fn(),
  github: vi.fn<(url: URL) => Response>(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({
    users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken },
  }),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: vi.fn(), query: mocks.query } }));

import { GITHUB_NOT_LINKED, NO_GITHUB_REPOSITORY } from "@/features/projects/constants";
import { GITHUB_ISSUES_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";
import { POST } from "./route";

const githubError = (status: number, message = "GitHub error", headers: Record<string, string> = {}) =>
  Response.json({ message }, { status, headers });
const issue = (number: number, more: object = {}) => ({
  number,
  title: `Issue ${number}`,
  body: "It breaks.",
  labels: [{ name: "bug" }],
  html_url: `https://github.com/octocat/widgets/issues/${number}`,
  ...more,
});

const ask = (body: object = { projectId: "p1" }) =>
  POST(new Request("http://localhost/api/github/issues", { method: "POST", body: JSON.stringify(body) }));
const asked = () => mocks.github.mock.calls[0][0];

describe("POST /api/github/issues", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimits();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
    mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
    mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
    mocks.query.mockResolvedValue({
      _id: "p1", ownerId: "user_1",
      githubSync: { repo: "octocat/widgets", branch: "main", lastSyncedSha: "abc", lastSyncedAt: 1 },
    });
    mocks.github.mockImplementation(() => Response.json([]));
    vi.stubGlobal("fetch", async (input: string) =>
      // Octokit reads the address, which a hand-made Response leaves empty.
      Object.defineProperty(mocks.github(new URL(input)), "url", { value: input }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lists the linked repository's open issues, without its pull requests and links to elsewhere", async () => {
    mocks.github.mockImplementation(() => Response.json([
      issue(3),
      issue(2, { pull_request: { url: "x" } }),
      issue(1, { html_url: "https://evil.example/octocat/widgets/issues/1" }),
    ]));

    const res = await ask();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      repo: "octocat/widgets",
      more: false,
      issues: [{
        number: 3, title: "Issue 3", labels: ["bug"], url: "https://github.com/octocat/widgets/issues/3",
        request: expect.stringContaining("> It breaks."),
      }],
    });
    expect(asked().pathname).toBe("/repos/octocat/widgets/issues");
    expect(asked().searchParams.get("state")).toBe("open");
    expect(mocks.github).toHaveBeenCalledOnce();
  });

  it("reads one page, and says when GitHub has more", async () => {
    mocks.github.mockImplementation(() => Response.json(Array.from({ length: 31 }, (_, i) => issue(i + 1))));
    const body = await (await ask()).json();
    expect(body.issues).toHaveLength(30);
    expect(body.more).toBe(true);
    expect(mocks.github).toHaveBeenCalledOnce();
  });

  it("searches that repository only, whatever is typed", async () => {
    mocks.github.mockImplementation(() => Response.json({ total_count: 1, incomplete_results: false, items: [issue(7)] }));
    const body = await (await ask({ projectId: "p1", search: 'login" repo:other/secret' })).json();
    expect(body.issues).toMatchObject([{ number: 7 }]);
    expect(asked().pathname).toBe("/search/issues");
    expect(asked().searchParams.get("q")).toBe('repo:octocat/widgets is:issue is:open "login" "repo:other/secret"');
  });

  it("reads another repository the user names, also in a project without a link", async () => {
    mocks.query.mockResolvedValue({ _id: "p1", ownerId: "user_1" });
    const res = await ask({ projectId: "p1", repo: "https://github.com/acme/app/issues" });
    expect((await res.json()).repo).toBe("acme/app");
    expect(asked().pathname).toBe("/repos/acme/app/issues");
    expect((await ask({ projectId: "p1", repo: "../user" })).status).toBe(400);
    expect(mocks.github).toHaveBeenCalledOnce();
  });

  it("refuses signed-out callers, other people's projects, bad input and missing links before asking GitHub", async () => {
    mocks.auth.mockResolvedValueOnce({ userId: null, has: () => false });
    expect((await ask()).status).toBe(401);
    expect((await ask({})).status).toBe(400);
    mocks.query.mockResolvedValueOnce(null);
    expect((await ask({ projectId: "p1", repo: "acme/app" })).status).toBe(404);
    mocks.query.mockResolvedValueOnce({ _id: "p1", ownerId: "user_1" });
    const noRepository = await ask();
    expect(noRepository.status).toBe(400);
    expect(await noRepository.json()).toMatchObject({ code: NO_GITHUB_REPOSITORY });
    mocks.getUserOauthAccessToken.mockResolvedValueOnce({ data: [] });
    const noToken = await ask();
    expect(noToken.status).toBe(400);
    expect(await noToken.json()).toMatchObject({ code: GITHUB_NOT_LINKED });
    expect(mocks.github).not.toHaveBeenCalled();
  });

  it("limits how often one user asks", async () => {
    for (let i = 0; i < GITHUB_ISSUES_RATE_LIMIT.limit; i++) await ask();
    expect((await ask()).status).toBe(429);
    expect(mocks.github).toHaveBeenCalledTimes(GITHUB_ISSUES_RATE_LIMIT.limit);
  });

  it.each([
    ["a used-up rate limit", githubError(403, "API rate limit exceeded", { "x-ratelimit-remaining": "0" }), 429, "rate limit"],
    ["a revoked sign-in", githubError(401), 400, "Reconnect GitHub"],
    ["a missing permission", githubError(403, "Resource not accessible"), 403, "Couldn't read octocat/widgets on GitHub"],
    ["a repository out of reach", githubError(404), 404, "Couldn't read octocat/widgets on GitHub"],
    ["issues being turned off", githubError(410), 404, "Issues are turned off"],
    ["a repository search can't find", githubError(422), 404, "can't search octocat/widgets"],
    ["an outage", githubError(500), 502, "couldn't be reached"],
  ])("explains %s", async (_, error, status, message) => {
    mocks.github.mockReturnValue(error);
    const res = await ask();
    expect(res.status).toBe(status);
    expect((await res.json()).error).toContain(message);
  });
});
