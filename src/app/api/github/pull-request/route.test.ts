import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  query: vi.fn(),
  settle: vi.fn(),
  /** What GitHub answers, by "METHOD /path". */
  github: new Map<string, (body: Record<string, unknown>) => Response>(),
  asked: [] as { call: string; body: Record<string, unknown> }[],
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({ users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken } }),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: vi.fn(), query: mocks.query } }));
vi.mock("@/features/projects/server/github-pull-request", async (original) => ({
  ...(await original<typeof import("@/features/projects/server/github-pull-request")>()),
  settleStoredSync: mocks.settle,
}));

import { GITHUB_NOT_LINKED } from "@/features/projects/constants";
import type { PullRequestAction, PullRequestView } from "@/features/projects/pull-request-review";
import { GITHUB_PULL_REQUEST_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";
import { POST as actPOST } from "./action/route";
import { POST as readPOST } from "./route";

const HEAD = "a".repeat(40);
const LINKED = {
  repo: "octocat/widgets",
  branch: "main",
  lastSyncedSha: "abc",
  lastSyncedAt: 1,
  pullRequest: { number: 7, url: "https://github.com/octocat/widgets/pull/7", branch: "codenaya-pr-x", headSha: HEAD, headAt: 2 },
};
const list = (...nodes: object[]) => ({ totalCount: nodes.length, nodes });
const pullNode = (changes: object = {}) => ({
  number: 7, title: "Add a page", url: LINKED.pullRequest.url, bodyText: "What it does", state: "OPEN", isDraft: false,
  baseRefName: "main", headRefName: "codenaya-pr-x", headRefOid: HEAD, author: { login: "octocat" },
  viewerDidAuthor: true, changedFiles: 1, commits: { totalCount: 2 }, reviewDecision: null, mergeStateStatus: "CLEAN",
  viewerCanEnableAutoMerge: false, viewerCanDisableAutoMerge: false, autoMergeRequest: null,
  comments: list(), reviews: list(), reviewThreads: list(), ...changes,
});
const repository = (pullRequest: object | null, changes: object = {}) => ({
  mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true, viewerDefaultMergeMethod: "SQUASH",
  pullRequests: { nodes: [{ number: 7, title: "Add a page" }] }, pullRequest, ...changes,
});
const GRAPHQL = "POST /graphql";
const PULL = "/repos/octocat/widgets/pulls/7";
const answers = (call: string, answer: (body: Record<string, unknown>) => Response) => mocks.github.set(call, answer);
const asked = (call: string) => mocks.asked.filter((request) => request.call === call).map(({ body }) => body);

const request = (body: object) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
const read = (body: object = { projectId: "p1" }) => readPOST(request(body));
const act = (action: PullRequestAction | object) => actPOST(request({ projectId: "p1", number: 7, action }));
const MERGE = { type: "merge", headSha: HEAD, base: "main", method: "squash" };

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  mocks.github.clear();
  mocks.asked.length = 0;
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
  mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
  mocks.query.mockResolvedValue({ _id: "p1", ownerId: "user_1", githubSync: LINKED });
  mocks.settle.mockResolvedValue(LINKED);
  answers(GRAPHQL, () => Response.json({ data: { repository: repository(pullNode()) } }));
  answers(`GET ${PULL}`, () => Response.json({ node_id: "PR_1", head: { sha: HEAD }, base: { ref: "main" } }));
  answers(`GET ${PULL}/files`, () =>
    Response.json([{ filename: "a.ts", status: "added", additions: 1, deletions: 0, patch: "+a" }]));
  vi.stubGlobal("fetch", async (input: string, init: { method?: string; body?: string }) => {
    const call = `${init.method ?? "GET"} ${new URL(input).pathname}`;
    const body = init.body ? JSON.parse(init.body) : {};
    mocks.asked.push({ call, body });
    const answer = mocks.github.get(call);
    if (!answer) throw new Error(`Unexpected request: ${call}`);
    return Object.defineProperty(answer(body), "url", { value: input });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each([["read", () => read()], ["act", () => act(MERGE)]])("%s", (_, call) => {
  it("refuses signed-out callers, other people's projects and unlinked ones before asking GitHub", async () => {
    mocks.auth.mockResolvedValueOnce({ userId: null, has: () => false });
    expect((await call()).status).toBe(401);
    mocks.query.mockResolvedValueOnce(null);
    expect((await call()).status).toBe(404);
    mocks.query.mockResolvedValueOnce({ _id: "p1", ownerId: "user_1" });
    expect((await call()).status).toBe(400);
    mocks.getUserOauthAccessToken.mockResolvedValueOnce({ data: [] });
    expect(await (await call()).json()).toMatchObject({ code: GITHUB_NOT_LINKED });
    expect(mocks.asked).toEqual([]);
  });

  it("limits how often one user asks", async () => {
    mocks.query.mockResolvedValue(null);
    for (let i = 0; i < GITHUB_PULL_REQUEST_RATE_LIMIT.limit; i++) await call();
    expect((await call()).status).toBe(429);
  });
});

describe("POST /api/github/pull-request", () => {
  it("shows the project's pull request with its comments, answers and files", async () => {
    answers(GRAPHQL, () => Response.json({ data: { repository: repository(pullNode({
      comments: list({ id: "c1", author: null, bodyText: "Second\u202E", createdAt: "2026-02-02T00:00:00Z" }),
      reviews: list(
        { id: "r1", author: { login: "ann" }, bodyText: "", state: "APPROVED", submittedAt: "2026-01-01T00:00:00Z" },
        { id: "r2", author: { login: "ann" }, bodyText: "", state: "COMMENTED", submittedAt: "2026-01-01T00:00:00Z" },
        { id: "r3", author: { login: "octocat" }, bodyText: "Mine, not sent", state: "PENDING", submittedAt: null },
      ),
      reviewThreads: list({ id: "t1", isResolved: false, path: "a.ts", line: 3, comments: {
        totalCount: 2, nodes: [{ id: "tc1", fullDatabaseId: "4294967296", author: { login: "ann" }, bodyText: "Why?", createdAt: "2026-01-01T00:00:00Z" }],
      } }),
    })) } }));

    const { pull } = (await (await read()).json()) as PullRequestView;

    expect(asked(GRAPHQL)[0].variables).toMatchObject({ owner: "octocat", repo: "widgets", number: 7, one: true });
    expect(pull).toMatchObject({ number: 7, state: "open", merge: "ready", method: "squash", byViewer: true, autoMerge: false });
    expect(pull!.comments).toEqual([
      { id: "r1", author: "ann", body: "", at: "2026-01-01T00:00:00Z", verdict: "approved" },
      { id: "c1", author: "ghost", body: "Second", at: "2026-02-02T00:00:00Z" },
    ]);
    expect(pull!.threads).toMatchObject([{ path: "a.ts", line: 3, replyTo: 4294967296, more: true }]);
    expect(pull!.files).toMatchObject([{ path: "a.ts", status: "added", patch: "+a" }]);
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("falls back to the one last changed, and says when there is none", async () => {
    mocks.query.mockResolvedValue({ _id: "p1", githubSync: { ...LINKED, pullRequest: undefined } });
    answers(GRAPHQL, ({ variables }) => {
      const { one } = variables as { one: boolean };
      return Response.json({ data: { repository: repository(one ? pullNode() : null) } });
    });
    expect((await (await read()).json()).pull.number).toBe(7);

    answers(GRAPHQL, () => Response.json({ data: { repository: repository(null, { pullRequests: { nodes: [] } }) } }));
    expect(await (await read()).json()).toEqual({ open: [], pull: null });
  });

  it("lets the project sync again once its pull request was merged on GitHub", async () => {
    answers(GRAPHQL, () => Response.json({ data: { repository: repository(pullNode({ state: "MERGED" })) } }));
    expect((await (await read()).json()).pull.state).toBe("merged");
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), "test-key", "p1", LINKED);
  });

  it("uses a way to merge that the repository allows", async () => {
    answers(GRAPHQL, () => Response.json({ data: { repository: repository(pullNode(), { squashMergeAllowed: false, mergeCommitAllowed: false }) } }));
    expect((await (await read()).json()).pull.method).toBe("rebase");
  });

  it.each([
    ["NOT_FOUND", 404, "couldn't find"],
    ["FORBIDDEN", 403, "didn't allow"],
    ["RATE_LIMITED", 429, "rate limit"],
  ])("explains %s", async (type, status, message) => {
    answers(GRAPHQL, () => Response.json({ data: { repository: null }, errors: [{ type, message: "x" }] }));
    const res = await read();
    expect(res.status).toBe(status);
    expect((await res.json()).error).toContain(message);
  });
});

describe("POST /api/github/pull-request/action", () => {
  it("merges the commit the user saw, and saves that the project is in step", async () => {
    answers(`PUT ${PULL}/merge`, () => Response.json({ merged: true }));
    expect((await act(MERGE)).status).toBe(200);
    expect(asked(`PUT ${PULL}/merge`)).toEqual([{ sha: HEAD, merge_method: "squash" }]);
    expect(mocks.settle).toHaveBeenCalledTimes(1);
  });

  it("says it merged even when saving that fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.settle.mockRejectedValue(new Error("down"));
    answers(`PUT ${PULL}/merge`, () => Response.json({ merged: true }));
    expect((await act(MERGE)).status).toBe(200);
  });

  it.each([
    ["new commits", { head: { sha: "b".repeat(40) }, base: { ref: "main" } }],
    ["another branch to merge into", { head: { sha: HEAD }, base: { ref: "production" } }],
  ])("stops when the pull request has %s", async (_, pull) => {
    answers(`GET ${PULL}`, () => Response.json({ node_id: "PR_1", ...pull }));
    for (const type of ["merge", "autoMerge", "approve"]) {
      const res = await act({ ...MERGE, type });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toContain("changed since you opened it");
    }
    expect(mocks.asked.every(({ call }) => call === `GET ${PULL}`)).toBe(true);
  });

  it("does not merge while a sync may be adding commits", async () => {
    mocks.query.mockResolvedValue({ _id: "p1", githubSync: LINKED, exportStatus: "exporting" });
    expect((await act(MERGE)).status).toBe(409);
    expect((await act({ ...MERGE, type: "autoMerge" })).status).toBe(409);
    expect(mocks.asked).toEqual([]);
  });

  it("passes on GitHub's reason for a refusal", async () => {
    answers(`PUT ${PULL}/merge`, () =>
      Response.json({ message: "At least 1 approving review is required", documentation_url: "https://docs.github.com/x" }, { status: 405 }));
    const res = await act(MERGE);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("GitHub refused this: At least 1 approving review is required");
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it("turns GitHub's own auto-merge on for that commit, and off", async () => {
    answers(GRAPHQL, () => Response.json({ data: {} }));
    expect((await act({ ...MERGE, type: "autoMerge" })).status).toBe(200);
    expect((await act({ type: "cancelAutoMerge" })).status).toBe(200);
    const [on, off] = asked(GRAPHQL);
    expect(on.query).toContain("enablePullRequestAutoMerge");
    expect(on.variables).toEqual({ id: "PR_1", mergeMethod: "SQUASH", sha: HEAD });
    expect(off.query).toContain("disablePullRequestAutoMerge");
  });

  it("comments, answers and approves", async () => {
    answers("POST /repos/octocat/widgets/issues/7/comments", () => Response.json({}, { status: 201 }));
    answers(`POST ${PULL}/comments/5/replies`, () => Response.json({}, { status: 201 }));
    answers(`POST ${PULL}/reviews`, () => Response.json({}));
    await act({ type: "comment", body: " Thanks " });
    await act({ type: "comment", body: "Done", replyTo: 5 });
    await act({ type: "approve", headSha: HEAD, base: "main" });
    expect(asked("POST /repos/octocat/widgets/issues/7/comments")).toEqual([{ body: "Thanks" }]);
    expect(asked(`POST ${PULL}/comments/5/replies`)).toEqual([{ body: "Done" }]);
    expect(asked(`POST ${PULL}/reviews`)).toEqual([{ commit_id: HEAD, event: "APPROVE" }]);
  });

  it("refuses an empty comment, one with a secret, and an unknown action", async () => {
    expect((await act({ type: "comment", body: "  " })).status).toBe(400);
    expect((await act({ type: "comment", body: `ghp_${"a".repeat(36)}` })).status).toBe(422);
    expect((await act({ type: "close" })).status).toBe(400);
    expect(mocks.asked).toEqual([]);
  });
});
