import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  account: vi.fn(), entitlement: vi.fn(),
  mutation: vi.fn(),
  platform: vi.fn(),
  openProviderKey: vi.fn(),
  buildAiSdkModel: vi.fn(),
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return {
    convex: { query: withEnvPlatform(mocks.query, mocks.platform, mocks.account), mutation: withEntitlement(mocks.mutation, mocks.account, mocks.entitlement) },
  };
});
vi.mock("./sealed-key", () => ({ openProviderKey: mocks.openProviderKey }));
vi.mock("./ai-sdk-model", () => ({ buildAiSdkModel: mocks.buildAiSdkModel }));

import { PROVIDER_KEY_ERROR_CODE } from "../registry";
import { resolveEditorModel, withEditorModel } from "./editor-model";
import { ProviderKeyError } from "./resolve-run-model";

const SECRET = "sk-user-secret-key-1234";

const anthropicKey = {
  _id: "key_1",
  userId: "user_1",
  provider: "anthropic" as const,
  label: "Work key",
  status: "active" as const,
};

const customKey = {
  _id: "key_2",
  userId: "user_1",
  provider: "custom" as const,
  label: "Groq",
  baseUrl: "https://api.groq.test/openai/v1",
  modelIds: ["llama-4-scout", "llama-4-maverick"],
  status: "active" as const,
};

const resolve = () =>
  resolveEditorModel({ internalKey: "ik", userId: "user_1" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  mocks.openProviderKey.mockResolvedValue(SECRET);
  mocks.buildAiSdkModel.mockImplementation((target) => ({ byok: target }));
});

describe("resolveEditorModel", () => {
  it("uses the platform provider's small model without a default key", async () => {
    mocks.query.mockResolvedValue(null);

    const resolved = await resolve();

    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), {
      internalKey: "ik",
      userId: "user_1",
    });
    expect(resolved?.key).toBeUndefined();
    expect(resolved?.model).toEqual({
      byok: { provider: "openrouter", apiKey: "sk-or-platform", model: "anthropic/claude-haiku-5.5" },
    });
    expect(mocks.openProviderKey).not.toHaveBeenCalled();
  });

  it("returns null without a default key when the platform is not configured", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    mocks.query.mockResolvedValue(null);

    expect(await resolve()).toBeNull();
  });

  describe("with a saved catalog (ADR 0010)", () => {
    const utility = {
      id: "haiku",
      name: "Claude Haiku 4.5",
      vendor: "Anthropic",
      provider: "anthropic",
      providerModelId: "claude-haiku-4-5",
      vision: false,
      tools: "confirmed",
      pricing: { mode: "blended", usdPerMTok: 1 },
      access: "everyone",
      hidden: true,
    };
    const catalog = {
      models: [{ ...utility, id: "grok", provider: "openrouter", providerModelId: "x-ai/grok-4.7", hidden: false }, utility],
      defaultModelId: "grok",
      utilityModelId: "haiku",
    };

    beforeEach(() => {
      mocks.platform.mockReturnValue(catalog);
      mocks.query.mockResolvedValue(null);
    });

    it("runs on the utility model's route and key", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");

      expect((await resolve())?.model).toEqual({
        byok: { provider: "anthropic", apiKey: "sk-ant-platform", model: "claude-haiku-4-5" },
      });
    });

    it("falls back to the default model's route when the utility route has no key", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      vi.spyOn(console, "error").mockImplementation(() => {});

      expect((await resolve())?.model).toEqual({
        byok: { provider: "openrouter", apiKey: "sk-or-platform", model: "x-ai/grok-4.7" },
      });

      vi.stubEnv("OPENROUTER_API_KEY", "");
      expect(await resolve()).toBeNull();
    });
  });

  it("uses the default key's provider and its small model", async () => {
    mocks.query.mockResolvedValue({ key: anthropicKey, modelId: "claude-opus-5-5" });
    vi.stubEnv("OPENROUTER_API_KEY", "");

    const resolved = await resolve();

    expect(resolved?.model).toEqual({
      byok: {
        provider: "anthropic",
        apiKey: SECRET,
        baseUrl: undefined,
        model: "claude-haiku-5-5",
      },
    });
    expect(resolved?.key).toEqual({ _id: "key_1", userId: "user_1", label: "Work key" });
  });

  it("uses the default model on a custom endpoint", async () => {
    mocks.query.mockResolvedValue({ key: customKey, modelId: "llama-4-maverick" });

    const resolved = await resolve();

    expect(resolved?.model).toEqual({
      byok: {
        provider: "custom",
        apiKey: SECRET,
        baseUrl: customKey.baseUrl,
        model: "llama-4-maverick",
      },
    });
  });

  it.each([
    ["is gone", { key: null, modelId: "claude-opus-5-5" }, /no longer exists/],
    [
      "is marked invalid",
      { key: { ...anthropicKey, status: "invalid" }, modelId: "claude-opus-5-5" },
      /Work key key was rejected/,
    ],
    ["no longer offers the model", { key: customKey, modelId: "retired" }, /no longer offers retired/],
  ])("throws a ProviderKeyError when the default key %s", async (_, byok, message) => {
    mocks.query.mockResolvedValue(byok);

    const error = await resolve().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderKeyError);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message).toContain("Settings → AI providers");
    expect((error as Error).message).not.toContain(SECRET);
    expect(mocks.openProviderKey).not.toHaveBeenCalled();
  });
});

describe("withEditorModel", () => {
  const run = (generate: Parameters<typeof withEditorModel>[1]) =>
    withEditorModel({ userId: "user_1" }, generate);

  it("passes the resolved model to the generation", async () => {
    mocks.query.mockResolvedValue({ key: anthropicKey, modelId: "claude-opus-5-5" });
    const generate = vi.fn(async () => Response.json({ suggestion: "x" }));

    const response = await run(generate);

    expect(response.status).toBe(200);
    expect(generate).toHaveBeenCalledWith({
      byok: expect.objectContaining({ provider: "anthropic", model: "claude-haiku-5-5" }),
    });
  });

  it("passes thinking: false through to the model, platform or key", async () => {
    const generate = vi.fn(async () => Response.json({ suggestion: "x" }));

    mocks.query.mockResolvedValue({ key: anthropicKey, modelId: "claude-opus-5-5" });
    await withEditorModel({ userId: "user_1", thinking: false }, generate);
    mocks.query.mockResolvedValue(null);
    await withEditorModel({ userId: "user_1", thinking: false }, generate);

    expect(mocks.buildAiSdkModel.mock.calls.map(([target]) => target.thinking)).toEqual([false, false]);
  });

  it("answers 503 when AI is not configured", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    mocks.query.mockResolvedValue(null);
    const generate = vi.fn();

    expect((await run(generate)).status).toBe(503);
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "");
    expect((await run(generate)).status).toBe(503);
    expect(generate).not.toHaveBeenCalled();
  });

  it("answers a typed 422 for an unusable key, without calling the provider", async () => {
    mocks.query.mockResolvedValue({ key: null, modelId: "claude-opus-5-5" });
    const generate = vi.fn();

    const response = await run(generate);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: PROVIDER_KEY_ERROR_CODE });
    expect(generate).not.toHaveBeenCalled();
  });

  it("marks a key the provider refuses invalid and answers a typed 422", async () => {
    mocks.query.mockResolvedValue({ key: anthropicKey, modelId: "claude-opus-5-5" });

    const response = await run(async () => {
      throw Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
    });

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toEqual({
      error: expect.stringContaining("Work key key was rejected"),
      code: PROVIDER_KEY_ERROR_CODE,
    });
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(mocks.mutation).toHaveBeenCalledWith(expect.anything(), {
      internalKey: "ik",
      keyId: "key_1",
      userId: "user_1",
      status: "invalid",
      statusMessage: expect.any(String),
    });
  });

  it("rethrows other failures, and platform failures, unchanged", async () => {
    const outage = new Error("503 Service Unavailable");
    mocks.query.mockResolvedValue({ key: anthropicKey, modelId: "claude-opus-5-5" });
    await expect(run(async () => Promise.reject(outage))).rejects.toBe(outage);

    const unauthorized = new Error("401 Unauthorized");
    mocks.query.mockResolvedValue(null);
    await expect(run(async () => Promise.reject(unauthorized))).rejects.toBe(unauthorized);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });
});

it("refuses platform utility inference at zero but preserves a default BYOK key", async () => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  const now = new Date();
  mocks.query.mockResolvedValue(null);
  mocks.account.mockReturnValue({
    plan: "free", periodStartsAt: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), periodUsed: 20,
    dayStartsAt: now.setUTCHours(0, 0, 0, 0), dayUsed: 20,
  });
  const generate = vi.fn();
  expect((await withEditorModel({ userId: "user_1" }, generate)).status).toBe(402);
  expect(generate).not.toHaveBeenCalled();
  mocks.query.mockResolvedValue({ key: anthropicKey, modelId: "claude-opus-5-5" });
  generate.mockResolvedValue(new Response("ok"));
  expect((await withEditorModel({ userId: "user_1" }, generate)).status).toBe(200);
});

it.each([
  { platformAllowed: true, creditsLeft: 0, dayLeft: 60 },
  { platformAllowed: false, creditsLeft: 20, dayLeft: 60 },
])("honors effective platform utility availability: %j", async view => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  mocks.query.mockResolvedValue(null);
  mocks.entitlement.mockReturnValue(view);
  const generate = vi.fn();
  expect((await withEditorModel({ userId: "user_1" }, generate)).status).toBe(402);
  expect(generate).not.toHaveBeenCalled();
  mocks.query.mockResolvedValue({ key: anthropicKey, modelId: "claude-opus-5-5" });
  generate.mockResolvedValue(new Response("ok"));
  expect((await withEditorModel({ userId: "user_1" }, generate)).status).toBe(200);
});
