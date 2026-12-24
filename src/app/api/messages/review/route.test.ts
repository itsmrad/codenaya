import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  query: vi.fn(),
  mutation: vi.fn(),
  catalog: vi.fn(),
  generateObject: vi.fn(),
  openProviderKey: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation) } };
});
vi.mock("@/features/ai-providers/server/sealed-key", () => ({ openProviderKey: mocks.openProviderKey }));
vi.mock("ai", async (original) => ({ ...(await original<object>()), generateObject: mocks.generateObject }));

import { PRICED_CATALOG } from "@/features/ai-providers/server/active-platform.mock";
import { resetRateLimits } from "@/lib/rate-limit";

import { POST } from "./route";

const post = () =>
  POST(new Request("http://localhost/api/messages/review", { method: "POST", body: JSON.stringify({ messageId: "m1" }) }));

const [grok] = PRICED_CATALOG.models;
const other = { ...grok, id: "vendor/other", name: "Other", providerModelId: "vendor/other" };

const run = {
  done: false,
  runModel: { modelId: grok.id, label: "Grok" } as Record<string, unknown>,
  request: "Make it blue",
  reply: "Done.",
  guidance: "\n\n## Project instructions\nAlways use euros.",
  files: [{ path: "a.ts", status: "modified", patch: "@@ line 1 @@\n-red\n+blue" }],
};
const key = {
  _id: "key_1", userId: "user_1", provider: "custom", label: "Mine", status: "active",
  baseUrl: "https://ai.example.test/v1", modelIds: ["small", "large"],
};
const answers = (found: object) =>
  mocks.query.mockImplementation(async (ref) => (getFunctionName(ref) === "runReports:runForServer" ? found : key));
const finished = () =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === "runReports:finish").map(([, args]) => args);

describe("POST /api/messages/review", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    resetRateLimits();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.openProviderKey.mockResolvedValue("sk-own");
    mocks.catalog.mockReturnValue({ ...PRICED_CATALOG, models: [grok, other] });
    mocks.mutation.mockImplementation(async (ref) => (getFunctionName(ref) === "runReports:start" ? "report_1" : null));
    mocks.generateObject.mockResolvedValue({
      object: {
        problems: [
          { title: "Crashes", detail: "On an empty list.", file: "a.ts", line: 7 },
          { title: "Leaks", detail: "The token.", file: "made-up.ts", line: 0 },
        ],
      },
      usage: { inputTokens: 15_000, outputTokens: 5_000 },
    });
    answers(run);
  });

  it("asks a model other than the run's, with the project's rules, and charges for it", async () => {
    expect((await post()).status).toBe(200);

    expect(mocks.generateObject.mock.calls[0][0].prompt).toContain("Always use euros.");
    expect(finished()).toEqual([
      expect.objectContaining({
        modelLabel: "Codenaya · Other",
        // A file the run didn't change is not named.
        problems: [
          { title: "Crashes", detail: "On an empty list.", file: "a.ts", line: 7 },
          { title: "Leaks", detail: "The token." },
        ],
        charge: { modelId: "vendor/other", costUsd: 0.02 },
      }),
    ]);
  });

  it("falls back to the only model there is", async () => {
    mocks.catalog.mockReturnValue(PRICED_CATALOG);

    expect((await post()).status).toBe(200);
    expect(finished()[0].charge.modelId).toBe(grok.id);
  });

  it("uses another model of the user's own key, free", async () => {
    answers({ ...run, runModel: { keyId: "key_1", modelId: "small", label: "Mine · small" } });

    expect((await post()).status).toBe(200);
    expect(finished()[0].modelLabel).toContain("large");
    expect(finished()[0]).not.toHaveProperty("charge");
  });

  it("saves a review that found nothing", async () => {
    mocks.generateObject.mockResolvedValue({ object: { problems: [] }, usage: {} });

    expect((await post()).status).toBe(200);
    expect(finished()[0].problems).toEqual([]);
  });

  it("refuses signed-out callers", async () => {
    mocks.auth.mockResolvedValue({ userId: null });

    expect((await post()).status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
