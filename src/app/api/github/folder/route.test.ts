import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  query: vi.fn(),
  send: vi.fn(),
  /** What GitHub answers, by "METHOD /path". */
  github: new Map<string, () => Response>(),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({ users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken } }),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: vi.fn(), query: mocks.query } }));
vi.mock("@/inngest/client", () => ({ inngest: { send: mocks.send, createFunction: () => ({}) } }));

import { resetRateLimits } from "@/lib/rate-limit";
import { POST } from "./route";

const LINKED = { path: "api", ready: true };
let project: Record<string, unknown>;
let running: boolean;

const post = async (body: object = {}) => {
  const response = await POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify({ projectId: "p1", ...body }) }));
  return { status: response.status, body: await response.json() };
};
const add = (change: object = {}) => post({ add: { repo: "https://github.com/octocat/api", folder: "api", ...change } });
const repo = (change: object = {}) => () =>
  Response.json({ full_name: "octocat/api", default_branch: "main", archived: false, permissions: { push: true }, ...change });

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  running = false;
  // Not linked to a repository of its own: that isn't needed.
  project = { _id: "p1", ownerId: "user_1" };
  mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
  mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
  mocks.send.mockResolvedValue({ ids: ["evt_1"] });
  mocks.query.mockImplementation(async (fn) => (getFunctionName(fn) === "githubSync:isAgentRunning" ? running : project));
  mocks.github.clear();
  mocks.github.set("GET /repos/octocat/api", repo());
  mocks.github.set("GET /repos/octocat/api/git/ref/heads%2Fmain", () => Response.json({ object: { sha: "a0" } }));
  vi.stubGlobal("fetch", async (input: string | URL, init: { method?: string } = {}) => {
    const answer = mocks.github.get(`${init.method ?? "GET"} ${new URL(input).pathname}`);
    return Object.defineProperty(answer?.() ?? Response.json({ message: "Not Found" }, { status: 404 }), "url", { value: String(input) });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("starts an import of the default branch at its head", async () => {
  expect((await add()).status).toBe(200);
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
    name: "github/folder.sync",
    data: {
      projectId: "p1",
      userId: "user_1",
      add: { folder: "api", sync: { repo: "octocat/api", branch: "main", lastSyncedSha: "a0", lastSyncedAt: expect.any(Number) } },
    },
  });
});

it("starts a push of the folder with the user's answer to the secret check", async () => {
  project.folderRepo = LINKED;
  expect((await post({ acknowledged: true })).status).toBe(200);
  expect(mocks.send.mock.calls[0][0].data).toEqual({ projectId: "p1", userId: "user_1", acknowledged: true });
});

it.each([
  ["a folder in a folder", { folder: "a/b" }],
  ["a hidden folder", { folder: ".git" }],
  ["a folder that pushes leave out", { folder: "node_modules" }],
  ["another host", { repo: "https://example.com/octocat/api" }],
  ["a bad branch", { branch: "a..b" }],
])("refuses %s", async (_, change) => {
  expect((await add(change)).status).toBe(400);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("refuses a repository the user can't write to, one that is missing, and a missing branch", async () => {
  expect((await add({ branch: "gone" })).status).toBe(404);
  mocks.github.set("GET /repos/octocat/api", repo({ permissions: { push: false } }));
  expect((await add()).body.error).toContain("can't write to octocat/api");
  mocks.github.delete("GET /repos/octocat/api");
  expect((await add()).status).toBe(404);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("refuses the project's own repository, under an old name too", async () => {
  project.githubSync = { repo: "octocat/new-name", branch: "main" };
  mocks.github.set("GET /repos/octocat/api", repo({ full_name: "octocat/new-name" }));
  expect((await add()).body.error).toContain("own repository");
  expect(mocks.send).not.toHaveBeenCalled();
});

it("refuses a third repository, an unfinished import, a running agent and a running sync", async () => {
  expect((await post()).status).toBe(400);
  project.folderRepo = LINKED;
  expect((await add()).status).toBe(409);
  project.folderRepo = { ...LINKED, ready: false };
  expect((await post()).body.error).toContain("didn't finish");
  project.folderRepo = LINKED;
  running = true;
  expect((await post()).status).toBe(409);
  running = false;
  project.exportStatus = "exporting";
  expect((await post()).status).toBe(409);
  expect(mocks.send).not.toHaveBeenCalled();
});
