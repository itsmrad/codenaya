import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/features/auth/server/require-user-id", () => ({ requireUserId: mocks.auth }));

import { forgetSandbox } from "@/features/sandbox-preview/server/sandbox-registry";
import { resetRateLimits } from "@/lib/rate-limit";

import { GET, PATCH } from "./route";

// The real registry, adapter and E2B SDK over a faked network: what counts as "gone" is decided in all three.
const fetchMock = vi.fn<(input: Request | URL | string, init?: RequestInit) => Promise<Response>>();
const LEFT_MS = 20 * 60_000;
const running = (over = {}) => ({
  sandboxID: "sbx1", templateID: "t", envdVersion: "0.5.2", envdAccessToken: "envd", state: "running",
  metadata: { userId: "alice" }, startedAt: new Date().toISOString(), endAt: new Date(Date.now() + LEFT_MS).toISOString(), ...over,
});
const json = (status: number, body: unknown) => () => Response.json(body, { status });
const GONE = json(404, { code: 404, message: "sandbox sbx1 not found" });
const PROXY_404 = () => new Response("<html>404 Not Found</html>", { status: 404, headers: { "Content-Type": "text/html" } });

/** `read` answers E2B's GET of the sandbox; its daemon, where files are written, answers `write`. */
const serve = (read: () => Response | Promise<Response>, write: () => Response = () => new Response("Sandbox not found", { status: 502 })) =>
  fetchMock.mockImplementation(async (input, init) => {
    const { method, url } = input instanceof Request ? input : new Request(input, init);
    const { pathname } = new URL(url);
    if (pathname === "/files") return write();
    if (method === "POST" && pathname === "/sandboxes/sbx1/connect") return Response.json(running());
    if (method === "GET" && pathname === "/sandboxes/sbx1") return read();
    throw new Error(`unexpected request: ${method} ${pathname}`);
  });
const requests = () => fetchMock.mock.calls.map(([input, init]) => {
  const { method, url } = input instanceof Request ? input : new Request(input, init);
  return `${method} ${new URL(url).pathname}`;
});

const at = (sandboxId = "sbx1") => ({ params: Promise.resolve({ sandboxId }) });
const check = (sandboxId?: string) => GET(new Request("http://localhost/api/sandbox/x"), at(sandboxId));
const sync = () => PATCH(new Request("http://localhost/api/sandbox/x", {
  method: "PATCH", body: JSON.stringify({ files: [{ path: "src/App.tsx", content: "x" }] }),
}), at());
const notFound = { error: "Sandbox not found", code: "sandbox_gone" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("E2B_API_KEY", "e2b_ours");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "");
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  resetRateLimits();
  mocks.auth.mockResolvedValue({ userId: "alice", unauthorized: null });
});
afterEach(() => {
  forgetSandbox("sbx1");
  fetchMock.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("GET /api/sandbox/[sandboxId]", () => {
  it("says how long a running preview has left, by reads that can't extend its life", async () => {
    serve(json(200, running()));
    const response = await check();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "running", endsInMs: LEFT_MS });
    expect(new Set(requests())).toEqual(new Set(["GET /sandboxes/sbx1"]));
  });

  it.each([
    ["the provider no longer has it", GONE],
    ["its end has passed", json(200, running({ endAt: new Date(0).toISOString() }))],
    ["it is paused", json(200, running({ state: "paused" }))],
    ["it is another user's", json(200, running({ metadata: { userId: "bob" } }))],
  ])("gives today's 404 when %s", async (_, read) => {
    serve(read);
    const response = await check();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(notFound);
  });

  it.each(["../sbx", "other:sbx1", "e2b~conn1:sbx1"])("gives the same 404 for %j, asking nobody", async (id) => {
    const response = await check(id);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(notFound);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a proxy's 404", PROXY_404],
    ["a 404 without a body", () => new Response(null, { status: 404, headers: { "Content-Length": "0" } })],
    ["401", json(401, { code: 401, message: "secret text" })],
    ["403", json(403, { code: 403, message: "secret text" })],
    ["429", json(429, { code: 429, message: "secret text" })],
    ["500", json(500, { code: 500, message: "secret text" })],
    ["no answer", () => Promise.reject(new TypeError("secret text"))],
    ["a timeout", () => Promise.reject(new DOMException("secret text", "TimeoutError"))],
  ])("doesn't know after %s, and passes no provider text on", async (_, read) => {
    serve(read);
    const response = await check();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "The preview could not be checked" });
  });

  it("asks nothing without a signed-in user, and stops a runaway client", async () => {
    serve(json(200, running()));
    mocks.auth.mockResolvedValueOnce({ unauthorized: Response.json({}, { status: 401 }) });
    expect((await check()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    for (let i = 0; i < 60; i++) await check();
    expect((await check()).status).toBe(429);
  });
});

describe("a sync to a sandbox whose handle this server still holds", () => {
  it("says at once that the sandbox is gone", async () => {
    serve(json(200, running()), () => Response.json([{ path: "/a" }]));
    expect((await sync()).status).toBe(200);
    serve(GONE);
    const response = await sync();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(notFound);
  });

  it.each([
    ["still runs", json(200, running())],
    ["can't be read", json(500, { code: 500, message: "down" })],
    ["answers with a proxy's 404", PROXY_404],
  ])("fails as before when the sandbox %s", async (_, read) => {
    serve(json(200, running()), () => Response.json([{ path: "/a" }]));
    await sync();
    serve(read);
    expect((await sync()).status).toBe(500);
  });
});
