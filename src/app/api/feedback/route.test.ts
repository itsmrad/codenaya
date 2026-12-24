import { beforeEach, describe, expect, test, vi } from "vitest";

import { FEEDBACK_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";

import { POST } from "./route";

const { auth, mutation } = vi.hoisted(() => ({ auth: vi.fn(), mutation: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation } }));

const post = (body: unknown) =>
  POST(new Request("http://test/api/feedback", { method: "POST", body: JSON.stringify(body) }));
const report = { message: "Broken", details: { page: "/projects/abc" } };

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
  auth.mockResolvedValue({ userId: "user_1" });
  mutation.mockReset().mockResolvedValue(null);
});

describe("POST /api/feedback", () => {
  test("refuses signed-out callers", async () => {
    auth.mockResolvedValue({ userId: null });
    expect((await post(report)).status).toBe(401);
    expect(mutation).not.toHaveBeenCalled();
  });

  test("stores under the signed-in user, not a claimed one", async () => {
    expect((await post({ ...report, userId: "user_other" })).status).toBe(200);
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { internalKey: "key", userId: "user_1", ...report });
  });

  test("forwards the form's request id", async () => {
    const requestId = "11111111-1111-4111-8111-111111111111";
    expect((await post({ ...report, requestId })).status).toBe(200);
    expect(mutation).toHaveBeenCalledWith(expect.anything(), {
      internalKey: "key",
      userId: "user_1",
      ...report,
      requestId,
    });
  });

  test("refuses empty text and unknown details", async () => {
    expect((await post({ message: " ", details: {} })).status).toBe(400);
    expect((await post({ message: "x", details: { cookie: "a" } })).status).toBe(400);
    expect(mutation).not.toHaveBeenCalled();
  });

  test("passes on why a picture was refused", async () => {
    mutation.mockResolvedValue("Pictures must be PNG");
    const response = await post(report);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Pictures must be PNG" });
  });

  test("rate limits each user", async () => {
    for (let i = 0; i < FEEDBACK_RATE_LIMIT.limit; i++) expect((await post(report)).status).toBe(200);
    expect((await post(report)).status).toBe(429);
    auth.mockResolvedValue({ userId: "user_2" });
    expect((await post(report)).status).toBe(200);
  });
});
