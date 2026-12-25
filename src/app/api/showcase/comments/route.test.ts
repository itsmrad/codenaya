import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { MAX_COMMENT_LENGTH } from "@/features/showcase/comment";
import { resetRateLimits, SHOWCASE_COMMENT_RATE_LIMIT } from "@/lib/rate-limit";

import { POST } from "./route";

const { auth, mutation } = vi.hoisted(() => ({ auth: vi.fn(), mutation: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation } }));

const post = (body: unknown) =>
  POST(new Request("http://test/api/showcase/comments", { method: "POST", body: JSON.stringify(body) }));
const comment = { showcaseProjectId: "entry", body: "Nice" };

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
  auth.mockResolvedValue({ userId: "user_1" });
  mutation.mockReset().mockResolvedValue(null);
});

describe("POST /api/showcase/comments", () => {
  test("refuses signed-out callers", async () => {
    auth.mockResolvedValue({ userId: null });
    expect((await post(comment)).status).toBe(401);
    expect(mutation).not.toHaveBeenCalled();
  });

  test("stores under the signed-in user, not a claimed one", async () => {
    expect((await post({ ...comment, userId: "user_other" })).status).toBe(200);
    expect(mutation).toHaveBeenCalledWith(expect.anything(), { internalKey: "key", userId: "user_1", ...comment });
  });

  test("refuses empty and too long text", async () => {
    expect((await post({ ...comment, body: "  " })).status).toBe(400);
    expect((await post({ ...comment, body: "x".repeat(MAX_COMMENT_LENGTH + 1) })).status).toBe(400);
    expect(mutation).not.toHaveBeenCalled();
  });

  test("says why Convex refused", async () => {
    mutation.mockRejectedValue(new ConvexError({ code: "NOT_FOUND", message: "Gone" }));
    const response = await post(comment);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Gone" });
  });

  test("rate limits each user", async () => {
    for (let i = 0; i < SHOWCASE_COMMENT_RATE_LIMIT.limit; i++) expect((await post(comment)).status).toBe(200);
    expect((await post(comment)).status).toBe(429);
    auth.mockResolvedValue({ userId: "user_2" });
    expect((await post(comment)).status).toBe(200);
  });
});
