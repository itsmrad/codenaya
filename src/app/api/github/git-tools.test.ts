import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  query: vi.fn(),
  mutation: vi.fn(),
  send: vi.fn(),
  /** What GitHub answers, by "METHOD /path". */
  github: new Map<string, (body: Record<string, unknown>) => Response>(),
  asked: [] as { call: string; body: Record<string, unknown> }[],
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({ users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken } }),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: mocks.mutation, query: mocks.query } }));
vi.mock("@/inngest/client", () => ({ inngest: { send: mocks.send, createFunction: () => ({}) } }));

import { gitBlobSha } from "@/features/projects/inngest/push-to-github";
import { resetRateLimits } from "@/lib/rate-limit";
import { POST as branchesPOST } from "./branches/route";
import { POST as changesPOST } from "./changes/route";
import { POST as commitsPOST } from "./commits/route";
import { POST as pushPOST } from "./push/route";

const REPO = "/repos/octocat/widgets";
const LINKED = { repo: "octocat/widgets", branch: "main", lastSyncedSha: "sent", lastSyncedAt: 1 };
const SHA = "b".repeat(40);
let sync: Record<string, unknown>;
let files: Record<string, string>;
let running: boolean;
let status: string | undefined;

const post = (route: (request: Request) => Promise<Response>, body: object) =>
  route(new Request("http://localhost/api", { method: "POST", body: JSON.stringify({ projectId: "p1", ...body }) }));
const answers = (call: string, answer: (body: Record<string, unknown>) => Response) => mocks.github.set(call, answer);
const asked = (call: string) => mocks.asked.filter((request) => request.call === call).map(({ body }) => body);
const saved = (name: string) =>
  mocks.mutation.mock.calls.filter(([fn]) => getFunctionName(fn).endsWith(`:${name}`)).map(([, args]) => args);

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  mocks.github.clear();
  mocks.asked.length = 0;
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  sync = LINKED;
  files = { "a.ts": "one", "b.ts": "two" };
  running = false;
  status = undefined;
  mocks.auth.mockResolvedValue({ userId: "user_1", has: () => false });
  mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_test" }] });
  mocks.send.mockResolvedValue({ ids: ["evt_1"] });
  mocks.mutation.mockResolvedValue(null);
  mocks.query.mockImplementation(async (fn) => {
    const name = getFunctionName(fn);
    if (name === "githubSync:isAgentRunning") return running;
    if (name === "files:getTransferFiles") {
      return Object.entries(files).map(([path, content]) => ({ _id: path, name: path, type: "file", content, storageUrl: null }));
    }
    return { _id: "p1", ownerId: "user_1", githubSync: sync, exportStatus: status };
  });
  answers(`GET ${REPO}/git/commits/sent`, () => Response.json({ tree: { sha: "tree" } }));
  answers(`GET ${REPO}/git/trees/tree`, () => Response.json({
    truncated: false,
    tree: Object.entries({ "a.ts": "one", "b.ts": "two" }).map(([path, text]) => ({
      path, type: "blob", mode: "100644", sha: gitBlobSha(Buffer.from(text)),
    })),
  }));
  answers(`GET ${REPO}/git/ref/heads%2Fshop`, () => Response.json({ object: { sha: "shop-head" } }));
  vi.stubGlobal("fetch", async (input: string | URL, init: { method?: string; body?: string } = {}) => {
    const call = `${init.method ?? "GET"} ${new URL(input).pathname}`;
    const body = init.body ? JSON.parse(init.body) : {};
    mocks.asked.push({ call, body });
    const answer = mocks.github.get(call);
    if (!answer) throw new Error(`Unexpected request: ${call}`);
    return Object.defineProperty(answer(body), "url", { value: String(input) });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("POST /api/github/branches", () => {
  const change = (action: "create" | "switch", name: string) => post(branchesPOST, { action, name });

  it("lists the branches without the one kept for diverged pushes", async () => {
    answers(`GET ${REPO}`, () => Response.json({ default_branch: "main" }));
    answers(`GET ${REPO}/branches`, () => Response.json([{ name: "main" }, { name: "codenaya-sync" }, { name: "shop" }]));
    expect(await (await post(branchesPOST, {})).json()).toEqual({ current: "main", branches: ["main", "shop"], truncated: false });
  });

  it("creates a branch at the last commit sent and moves the link, unsent work included", async () => {
    files = { "a.ts": "edited here" };
    answers(`POST ${REPO}/git/refs`, () => Response.json({}, { status: 201 }));
    expect((await change("create", "feature/new")).status).toBe(200);
    expect(asked(`POST ${REPO}/git/refs`)).toEqual([{ ref: "refs/heads/feature/new", sha: "sent" }]);
    expect(saved("setGithubSync")).toMatchObject([{ githubSync: { ...LINKED, branch: "feature/new" }, expected: LINKED }]);
    // No file is written, by us or by a job.
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("leaves the link alone when the name is taken", async () => {
    answers(`POST ${REPO}/git/refs`, () => Response.json({ message: "Reference already exists" }, { status: 422 }));
    const response = await change("create", "shop");
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("shop already exists");
    expect(saved("setGithubSync")).toEqual([]);
  });

  it("switches through the pull job once everything here is on GitHub", async () => {
    expect((await change("switch", "shop")).status).toBe(200);
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
      name: "github/sync.pull",
      data: { projectId: "p1", userId: "user_1", sha: "shop-head", branch: "shop" },
    });
  });

  it("refuses to switch while a file isn't on GitHub, an agent runs or a sync is going", async () => {
    files = { "a.ts": "one", "b.ts": "edited here" };
    const response = await change("switch", "shop");
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("1 changed file isn't on GitHub yet");
    files = { "a.ts": "one", "b.ts": "two" };
    running = true;
    expect((await change("switch", "shop")).status).toBe(409);
    running = false;
    status = "exporting";
    expect((await change("switch", "shop")).status).toBe(409);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each(["", "has space", "a..b", "codenaya-sync", "main"])("refuses the name %j before asking GitHub", async (name) => {
    expect((await change("create", name)).ok).toBe(false);
    expect(mocks.asked).toEqual([]);
  });
});

describe("POST /api/github/changes", () => {
  it("lists what differs from the last commit sent", async () => {
    files = { "a.ts": "edited", "c.ts": "new" };
    expect(await (await post(changesPOST, {})).json()).toEqual({
      files: [{ path: "a.ts", change: "changed" }, { path: "b.ts", change: "removed" }, { path: "c.ts", change: "added" }],
      total: 3,
    });
  });

  it("puts one file back with GitHub's text, and deletes one that GitHub doesn't have", async () => {
    answers(`GET ${REPO}/git/blobs/${gitBlobSha(Buffer.from("one"))}`, () =>
      Response.json({ content: Buffer.from("one").toString("base64"), encoding: "base64" }));
    expect((await post(changesPOST, { discard: "a.ts" })).status).toBe(200);
    expect((await post(changesPOST, { discard: "c.ts" })).status).toBe(200);
    expect(saved("discardFileChange")).toMatchObject([{ path: "a.ts", file: { content: "one" } }, { path: "c.ts" }]);
    expect(saved("discardFileChange")[1].file).toBeUndefined();
  });

  it("never touches a private file", async () => {
    expect((await post(changesPOST, { discard: ".env" })).status).toBe(400);
    expect(mocks.asked).toEqual([]);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });
});

describe("POST /api/github/commits", () => {
  it("lists the linked branch's commits, without text that could disguise one", async () => {
    answers(`GET ${REPO}/commits`, () => Response.json([
      { sha: SHA, commit: { message: "Add shop\u202E\n\nDetails", author: { name: "Ann" }, committer: { date: "2026-02-02T00:00:00Z" } }, author: null },
    ]));
    expect(await (await post(commitsPOST, {})).json()).toEqual({
      commits: [{ sha: SHA, title: "Add shop", author: "Ann", at: "2026-02-02T00:00:00Z" }],
      more: false,
    });
  });

  it("shows what one commit changed, and takes only a full commit id", async () => {
    answers(`GET ${REPO}/commits/${SHA}`, () => Response.json({
      sha: SHA, html_url: "https://github.com/octocat/widgets/commit/b", commit: { message: "Add shop" },
      files: [{ filename: "a.ts", status: "added", additions: 1, deletions: 0, patch: "+a" }],
    }));
    expect(await (await post(commitsPOST, { sha: SHA })).json()).toMatchObject({
      message: "Add shop", total: 1, files: [{ path: "a.ts", status: "added", patch: "+a" }],
    });
    expect((await post(commitsPOST, { sha: "main" })).status).toBe(400);
  });
});

it("hands picked files to the push job, but never to a pull request", async () => {
  await post(pushPOST, { paths: ["a.ts"] });
  await post(pushPOST, { paths: ["a.ts"], pullRequest: {} });
  expect(mocks.send.mock.calls.map(([event]) => event.data.paths)).toEqual([["a.ts"], undefined]);
});
