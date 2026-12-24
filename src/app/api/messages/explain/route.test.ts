import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  query: vi.fn(),
  mutation: vi.fn(),
  catalog: vi.fn(),
  account: vi.fn(),
  entitlement: vi.fn(),
  generateObject: vi.fn(),
  openProviderKey: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return {
    convex: {
      query: withEnvPlatform(mocks.query, mocks.catalog, mocks.account),
      mutation: withEntitlement(mocks.mutation, mocks.account, mocks.entitlement),
    },
  };
});
vi.mock("@/features/ai-providers/server/sealed-key", () => ({ openProviderKey: mocks.openProviderKey }));
vi.mock("ai", async (original) => ({ ...(await original<object>()), generateObject: mocks.generateObject }));

import { NoObjectGeneratedError } from "ai";

import { PRICED_CATALOG } from "@/features/ai-providers/server/active-platform.mock";
import { RUN_REPORT_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";

import { POST } from "./route";

const post = (body: unknown = { messageId: "m1" }) =>
  POST(new Request("http://localhost/api/messages/explain", { method: "POST", body: JSON.stringify(body) }));

const run = {
  done: false,
  runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } as Record<string, unknown>,
  request: "Make it blue",
  reply: "Done.",
  files: [{ path: "index.html", status: "modified", patch: "-red\n+blue" }] as unknown[] | null,
};
const answer = {
  summary: "It is blue.",
  groups: [{ title: "Color", what: "The title is blue", why: "You asked", files: ["index.html", "made-up.ts"] }],
  tryOut: ["Open the page"],
};
const usage = { inputTokens: 15_000, outputTokens: 5_000 };

/** What the named mutation was called with. */
const sent = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === `runReports:${name}`).map(([, args]) => args);
const answers = (found: object) =>
  mocks.query.mockImplementation(async (ref) => (getFunctionName(ref) === "runReports:runForServer" ? found : null));

describe("POST /api/messages/explain", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    resetRateLimits();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.catalog.mockReturnValue(PRICED_CATALOG);
    mocks.mutation.mockImplementation(async (ref) => (getFunctionName(ref) === "runReports:start" ? "report_1" : null));
    mocks.generateObject.mockResolvedValue({ object: answer, usage });
    answers(run);
  });

  it("saves the tour with what it cost, linking only files the run changed", async () => {
    const res = await post();

    expect(res.status).toBe(200);
    expect(mocks.generateObject.mock.calls[0][0].prompt).toContain("-red\n+blue");
    expect(sent("finish")).toEqual([
      expect.objectContaining({
        userId: "user_1",
        reportId: "report_1",
        tour: { ...answer, groups: [{ ...answer.groups[0], files: ["index.html"] }] },
        // 20,000 tokens at $1 per million.
        charge: { modelId: "x-ai/grok-4.7", costUsd: 0.02 },
      }),
    ]);
  });

  it("doesn't ask a model again for a run that has its tour", async () => {
    answers({ ...run, done: true });

    expect((await post()).status).toBe(200);
    expect(mocks.generateObject).not.toHaveBeenCalled();
    expect(sent("start")).toEqual([]);
  });

  it("refuses before the model is asked when no credits are left", async () => {
    mocks.entitlement.mockReturnValue({ platformAllowed: true, plan: "free", creditsLeft: 0, reason: "month_used_up" });

    const res = await post();

    expect(res.status).toBe(402);
    expect(mocks.generateObject).not.toHaveBeenCalled();
    expect(sent("start")).toEqual([]);
  });

  it("doesn't ask twice while a tour is being written", async () => {
    mocks.mutation.mockResolvedValue(null);

    expect((await post()).status).toBe(409);
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("answers 404 for another user's run", async () => {
    mocks.query.mockRejectedValue(new ConvexError({ code: "FORBIDDEN", message: "Unauthorized access to this project" }));

    expect((await post()).status).toBe(404);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("says so when the changes are gone", async () => {
    answers({ ...run, files: null });

    expect((await post()).status).toBe(409);
    expect(mocks.generateObject).not.toHaveBeenCalled();
  });

  it("makes room for another try, uncharged, when the model doesn't answer", async () => {
    mocks.generateObject.mockRejectedValue(new Error("boom"));

    expect((await post()).status).toBe(502);
    expect(sent("finish")).toEqual([expect.not.objectContaining({ charge: expect.anything() })]);
    expect(sent("finish")[0]).not.toHaveProperty("tour");
  });

  it("charges for an answer that can't be used, as for a run", async () => {
    mocks.generateObject.mockRejectedValue(
      new NoObjectGeneratedError({ text: "nope", usage, response: {}, finishReason: "stop" } as never),
    );

    expect((await post()).status).toBe(502);
    expect(sent("finish")[0]).toMatchObject({ charge: { costUsd: 0.02 } });
    expect(sent("finish")[0]).not.toHaveProperty("tour");
  });

  it("explains a run on the user's own key with that key, free", async () => {
    const key = {
      _id: "key_1", userId: "user_1", provider: "custom", label: "Mine", status: "active",
      baseUrl: "https://ai.example.test/v1", modelIds: ["small"],
    };
    mocks.openProviderKey.mockResolvedValue("sk-own");
    mocks.query.mockImplementation(async (ref) =>
      getFunctionName(ref) === "runReports:runForServer"
        ? { ...run, runModel: { keyId: "key_1", modelId: "small", label: "Mine · small" } }
        : key);

    expect((await post()).status).toBe(200);
    expect(mocks.openProviderKey).toHaveBeenCalledWith(key);
    expect(sent("finish")[0]).toHaveProperty("tour");
    expect(sent("finish")[0]).not.toHaveProperty("charge");
  });

  it("refuses signed-out callers, bad bodies and too many calls", async () => {
    expect((await post({})).status).toBe(400);
    mocks.auth.mockResolvedValue({ userId: null });
    expect((await post()).status).toBe(401);
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    for (let i = 1; i < RUN_REPORT_RATE_LIMIT.limit; i++) await post();
    expect((await post()).status).toBe(429);
  });
});
