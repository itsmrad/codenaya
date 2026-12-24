import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  send: vi.fn(),
  token: vi.fn(),
}));
vi.mock("@/features/auth/server/require-user-id", () => ({
  requireUserId: async () => ({ userId: "alice" }),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/inngest/client", () => ({ inngest: { send: mocks.send } }));
vi.mock("@/features/projects/server/github-token", async (original) => ({
  ...(await original<object>()),
  getGithubToken: mocks.token,
}));

import { POST as cancel } from "./cancel/route";
import { POST as reset } from "./reset/route";
import { POST } from "./route";

const call = (route: typeof POST, body: object = { projectId: "project" }) =>
  route(new Request("http://localhost/api/github/export", { method: "POST", body: JSON.stringify(body) }));
const exportRepo = (body: object = {}) => call(POST, { projectId: "project", repoName: "app", ...body });
const statusWrite = () => {
  const [ref, args] = mocks.mutation.mock.calls[0];
  return [getFunctionName(ref), args];
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  mocks.query.mockResolvedValue({ _id: "project" });
  mocks.token.mockResolvedValue("token");
  mocks.send.mockResolvedValue({ ids: ["event"] });
});

describe("POST /api/github/export (#236)", () => {
  it("queues a private export unless asked otherwise, without the GitHub token", async () => {
    const response = await exportRepo();
    expect(await response.json()).toEqual({ success: true, projectId: "project", eventId: "event" });
    expect(mocks.send).toHaveBeenCalledWith({
      name: "github/export.repo",
      data: { projectId: "project", repoName: "app", visibility: "private", description: undefined, userId: "alice" },
    });
  });

  it.each([{ repoName: "" }, { repoName: "x".repeat(101) }, { visibility: "internal" }, { description: "x".repeat(351) }])(
    "refuses %o before anything is looked up",
    async (body) => {
      expect((await exportRepo(body)).status).toBe(400);
      expect(mocks.query).not.toHaveBeenCalled();
      expect(mocks.send).not.toHaveBeenCalled();
    },
  );

  it("says GitHub is not connected", async () => {
    mocks.token.mockResolvedValue(null);
    const response = await exportRepo();
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBeTruthy();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("refuses a project that already pushes to a repository", async () => {
    mocks.query.mockResolvedValue({ _id: "project", githubSync: { repo: "a/b" } });
    expect((await exportRepo()).status).toBe(409);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe("cancel and reset (#236)", () => {
  it("cancels the job and records that", async () => {
    expect((await call(cancel)).status).toBe(200);
    expect(mocks.send).toHaveBeenCalledWith({ name: "github/export.cancel", data: { projectId: "project" } });
    expect(statusWrite()).toEqual([
      "system:updateExportStatus",
      { internalKey: "test-key", projectId: "project", status: "cancelled" },
    ]);
  });

  it("clears the status and the link without sending an event", async () => {
    expect((await call(reset)).status).toBe(200);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(statusWrite()).toEqual([
      "system:updateExportStatus",
      { internalKey: "test-key", projectId: "project", status: undefined, repoUrl: undefined },
    ]);
  });
});
