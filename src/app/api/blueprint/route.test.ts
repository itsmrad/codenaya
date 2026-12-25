import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), generateObject: vi.fn(), query: vi.fn(), refusal: vi.fn() }));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("ai", () => ({ generateObject: mocks.generateObject }));
vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: vi.fn() } };
});
vi.mock("@/features/billing/credits", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/features/billing/credits")>(),
  creditLimitsEnforced: () => true,
  platformCreditRefusal: () => mocks.refusal(),
}));
vi.mock("@/features/billing/server/platform-permission", () => ({ readPlatformPermission: async () => ({}) }));

import { BLUEPRINT_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";

import { fakeTimeoutSignal, neverAnswers } from "../model-timeout.mock";
import { POST } from "./route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/blueprint", { method: "POST", body: JSON.stringify(body) }));

const DRAFT = { pages: [{ name: "Orders", about: "See new orders" }], data: [{ name: "Order", about: "date, total" }] };

describe("POST /api/blueprint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetRateLimits();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    vi.stubEnv("NEXT_PUBLIC_AI_PROVIDER", "openrouter");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.query.mockResolvedValue(null);
    mocks.refusal.mockReturnValue(null);
    mocks.generateObject.mockResolvedValue({ object: DRAFT });
  });

  it("drafts pages and data from the prompt", async () => {
    const res = await post({ prompt: "a CRM for $& bakery" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(DRAFT);
    expect(mocks.generateObject.mock.calls[0][0].prompt).toContain("a CRM for $& bakery");
  });

  it("never calls the model signed out, without a prompt, with a key in it or without credits", async () => {
    mocks.auth.mockResolvedValueOnce({ userId: null });
    expect((await post({ prompt: "a CRM" })).status).toBe(401);
    expect((await post({ prompt: "  " })).status).toBe(400);
    expect((await post({ prompt: "a CRM with ghp_abcdefghijklmnopqrstuvwxyz123456" })).status).toBe(422);
    mocks.refusal.mockReturnValue("You have no credits left.");
    const refused = await post({ prompt: "a CRM" });
    expect(refused.status).toBe(402);
    expect((await refused.json()).error).toBe("You have no credits left.");
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it.each([
    ["no usable page", () => Promise.resolve({ object: { pages: [{ name: " ", about: "" }], data: [] } })],
    ["an answer off the schema", () => Promise.reject(new Error("No object generated"))],
  ])("says so in plain words on %s", async (_, answer) => {
    mocks.generateObject.mockImplementation(answer);
    const res = await post({ prompt: "a CRM" });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Couldn't draft a plan. Try again, or fill it in yourself." });
  });

  it("gives up after 20 seconds", async () => {
    fakeTimeoutSignal();
    mocks.generateObject.mockImplementation(neverAnswers);
    let status: number | undefined;
    void post({ prompt: "a CRM" }).then((res) => (status = res.status));
    await vi.advanceTimersByTimeAsync(20_000 - 1);
    expect(mocks.generateObject).toHaveBeenCalled();
    expect(status).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(status).toBe(502);
    vi.useRealTimers();
  });

  it("rate limits per user", async () => {
    for (let i = 0; i < BLUEPRINT_RATE_LIMIT.limit; i++) expect((await post({ prompt: "a CRM" })).status).toBe(200);
    expect((await post({ prompt: "a CRM" })).status).toBe(429);
  });
});
