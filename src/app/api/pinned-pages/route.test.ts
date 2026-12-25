import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, test, vi } from "vitest";

import { PINNED_PAGE_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";

import { POST } from "./route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn(), mutation: vi.fn(), send: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/inngest/client", () => ({ inngest: { send: mocks.send } }));

const post = (body: unknown = { projectId: "p1", path: "/pricing" }) =>
  POST(new Request("http://test/api/pinned-pages", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
  vi.stubEnv("PINNED_PAGES_ENABLED", "true");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.auth.mockReset().mockResolvedValue({ userId: "user_1" });
  mocks.query.mockReset().mockResolvedValue({ _id: "p1" });
  mocks.mutation.mockReset().mockResolvedValue("pin_1");
  mocks.send.mockReset().mockResolvedValue({});
});

test("pins the page as the signed-in user and starts its picture", async () => {
  expect((await post()).status).toBe(200);
  expect(mocks.mutation.mock.calls[0][1]).toEqual({ internalKey: "key", ownerId: "user_1", projectId: "p1", path: "/pricing" });
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ name: "pinned-page/picture", data: { pinId: "pin_1", userId: "user_1" } });
});

test("does nothing at all while the feature is off", async () => {
  vi.stubEnv("PINNED_PAGES_ENABLED", "");
  expect((await post()).status).toBe(404);
  expect([mocks.auth, mocks.query, mocks.mutation, mocks.send].flatMap(({ mock }) => mock.calls)).toEqual([]);
});

test("refuses a signed-out caller, a bad body and another user's project", async () => {
  mocks.auth.mockResolvedValueOnce({ userId: null });
  expect((await post()).status).toBe(401);
  expect((await post({ projectId: "p1" })).status).toBe(400);
  mocks.query.mockResolvedValue(null);
  expect((await post()).status).toBe(404);
  expect(mocks.mutation).not.toHaveBeenCalled();
});

test("starts no second picture beside a running one", async () => {
  mocks.mutation.mockResolvedValue(null);
  expect((await post()).status).toBe(200);
  expect(mocks.send).not.toHaveBeenCalled();
});

test("passes on why a page was refused", async () => {
  mocks.mutation.mockRejectedValue(new ConvexError({ code: "LIMIT_EXCEEDED", message: "Unpin one first." }));
  const response = await post();
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Unpin one first.", code: "limit_exceeded" });
});

test("marks the pin as failed when the job could not start", async () => {
  mocks.send.mockRejectedValue(new Error("down"));
  expect((await post()).status).toBe(502);
  expect(getFunctionName(mocks.mutation.mock.calls[1][0])).toBe("pinnedPages:finish");
  expect(mocks.mutation.mock.calls[1][1]).toMatchObject({ pinId: "pin_1", result: { note: expect.any(String) } });
});

test("allows ten an hour", async () => {
  for (let i = 0; i < PINNED_PAGE_RATE_LIMIT.limit; i++) expect((await post()).status).toBe(200);
  expect((await post()).status).toBe(429);
});
