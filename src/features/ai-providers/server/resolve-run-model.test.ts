import type { Id } from "../../../../convex/_generated/dataModel";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  project: vi.fn(),
  platform: vi.fn(),
  account: vi.fn(), entitlement: vi.fn(),
  openProviderKey: vi.fn(),
  lookup: vi.fn(),
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  const query = withEnvPlatform(mocks.query, mocks.platform, mocks.account);
  return {
    convex: {
      // Run-side resolution reads the project's owner first; other queries keep their expectations.
      query: async (ref: Parameters<typeof query>[0], args: unknown) =>
        getFunctionName(ref) === "system:getProjectById" ? mocks.project(args) : query(ref, args),
      mutation: withEntitlement(mocks.mutation, mocks.account, mocks.entitlement),
    },
  };
});
vi.mock("./sealed-key", () => ({ openProviderKey: mocks.openProviderKey }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup }));

import { DEFAULT_AGENT_MODEL_ID } from "@/features/conversations/agent-models";
import { AUTO_NO_VISION_MESSAGE } from "@/features/ai-providers/auto-route";
import { PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import { PROMO_ENDS_AT, PROMO_REFUSAL_MESSAGES } from "@/features/promotions/github-promo";

import {
  ModelChoiceError,
  ProviderKeyError,
  isAutoChoice,
  isProviderKeyRejection,
  requireModelChoice,
  requireRunAllowed,
  resolveRunModel,
  resolveWorkerModel,
  runStartRefusal,
  takePromoRun,
  validateModelChoice,
} from "./resolve-run-model";

const SECRET = "sk-user-secret-key-1234";
// Promo-dependent tests pin the clock here so they don't expire with the promotion.
const BEFORE_PROMO_ENDS = PROMO_ENDS_AT - 24 * 60 * 60 * 1000;

const openAiKey = {
  _id: "key_1",
  userId: "user_1",
  provider: "openai" as const,
  label: "Work key",
  status: "active" as const,
};

const customKey = {
  _id: "key_2",
  userId: "user_1",
  provider: "custom" as const,
  label: "Groq",
  baseUrl: "https://api.groq.test/openai/v1",
  modelIds: ["llama-4-scout"],
  status: "active" as const,
};

/** A saved catalog model (ADR 0010): routed to OpenRouter under its own id unless overridden. */
const catalogModel = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  vendor: "v",
  provider: "openrouter",
  providerModelId: id,
  vision: true,
  tools: "confirmed",
  pricing: { mode: "blended", usdPerMTok: 1 },
  access: "everyone",
  hidden: false,
  ...extra,
});

/** The admin saved two models routed to Groq; the env still says OpenRouter. */
const GROQ_SAVED = {
  models: [
    catalogModel("llama-3.3-70b-versatile", "Llama 3.3 70B", { provider: "groq", vision: false }),
    catalogModel("qwen/qwen3-32b", "Qwen3 32B", { provider: "groq" }),
  ],
  defaultModelId: "llama-3.3-70b-versatile",
  utilityModelId: "llama-3.3-70b-versatile",
};

/**
 * Opus and Sonnet on the official Anthropic key for promo claimants (ADR
 * 0009), everything else on OpenRouter, titles and editor AI on a hidden mini.
 */
const ROUTED_SAVED = {
  models: [
    catalogModel("google/gemini-3.8-flash", "Gemini 3.8 Flash"),
    catalogModel("x-ai/grok-4.7", "Grok 4.7"),
    catalogModel("anthropic/claude-opus-5.5", "Claude Opus 5.5", {
      provider: "anthropic",
      providerModelId: "claude-opus-5-5",
      vision: false,
      access: "promo_counted",
    }),
    catalogModel("anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", {
      provider: "anthropic",
      providerModelId: "claude-sonnet-5-5",
      vision: false,
      access: "promo_unlimited",
    }),
    catalogModel("z-ai/glm-5.3", "GLM 5.3", { hidden: true }),
    catalogModel("openai/gpt-5.4-mini", "GPT-5.4 mini", { hidden: true }),
  ],
  defaultModelId: "google/gemini-3.8-flash",
  utilityModelId: "openai/gpt-5.4-mini",
};

/** `ROUTED_SAVED` with Opus offered to everyone, so no claim is involved. */
const OPUS_FOR_EVERYONE = {
  ...ROUTED_SAVED,
  models: ROUTED_SAVED.models.map((model) =>
    model.id === "anthropic/claude-opus-5.5" ? { ...model, access: "everyone" } : model,
  ),
};

/** The model and endpoint an AgentKit adapter was built for. */
const target = (model: unknown) => {
  const { url, authKey, options } = model as {
    url: string;
    authKey: string;
    options: { model: string };
  };
  return { url, id: options.model, authKey };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_BILLING_ENABLED", "");
  vi.stubEnv("NEXT_PUBLIC_AI_PROVIDER", "");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  mocks.project.mockResolvedValue({ ownerId: "real_owner" });
  mocks.openProviderKey.mockResolvedValue(SECRET);
  mocks.lookup.mockResolvedValue([{ address: "104.18.32.7", family: 4 }]);
});

describe("validateModelChoice (API route)", () => {
  const validate = (model: Parameters<typeof validateModelChoice>[0]["model"]) =>
    validateModelChoice({ internalKey: "ik", userId: "user_1", model });

  it("keeps the allowlist fallback for platform models, string or object", async () => {
    expect(await validate("anthropic/claude-opus-5.5")).toEqual({
      modelId: "anthropic/claude-opus-5.5",
      label: "Codenaya · Claude Opus 5.5",
      provider: "openrouter",
    });
    expect(await validate({ modelId: "evil/model" })).toMatchObject({
      modelId: DEFAULT_AGENT_MODEL_ID,
    });
    expect(await validate(undefined)).toMatchObject({ modelId: DEFAULT_AGENT_MODEL_ID });
    // Users can't pick the env catalog's hidden utility model.
    expect(await validate("anthropic/claude-haiku-5.5")).toMatchObject({ modelId: DEFAULT_AGENT_MODEL_ID });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("resolves platform ids against the env provider, so old ids keep working", async () => {
    vi.stubEnv("NEXT_PUBLIC_AI_PROVIDER", "anthropic");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");

    // An OpenRouter id saved before the switch runs on the new default.
    expect(await validate("anthropic/claude-opus-5.5")).toEqual({
      modelId: "claude-sonnet-5-5",
      label: "Codenaya · Claude Sonnet 5.5",
      provider: "anthropic",
    });
    expect(await validate("claude-opus-5-5")).toMatchObject({ modelId: "claude-opus-5-5" });
    // AgentKit's Anthropic adapter is text-only.
    await expect(
      validateModelChoice({ internalKey: "ik", userId: "user_1", model: "claude-opus-5-5", withImages: true }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("uses the admin's saved catalog over the env", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk-platform");
    mocks.platform.mockReturnValue(GROQ_SAVED);

    // An id the catalog doesn't list runs on its default.
    expect(await validate("anthropic/claude-opus-5.5")).toEqual({
      modelId: "llama-3.3-70b-versatile",
      label: "Codenaya · Llama 3.3 70B",
      provider: "groq",
    });
    expect(await validate("qwen/qwen3-32b")).toMatchObject({ modelId: "qwen/qwen3-32b" });
    // Vision comes from the saved selection.
    const withImages = (model: string) =>
      validateModelChoice({ internalKey: "ik", userId: "user_1", model, withImages: true });
    await expect(withImages("llama-3.3-70b-versatile")).rejects.toMatchObject({ status: 400 });
    expect(await withImages("qwen/qwen3-32b")).toMatchObject({ modelId: "qwen/qwen3-32b" });
  });

  it("refuses with 503 when the saved route's key is missing, whatever the env has", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.platform.mockReturnValue(GROQ_SAVED);

    await expect(validate("qwen/qwen3-32b")).rejects.toMatchObject({
      status: 503,
      code: "ai_not_configured",
    });
  });

  it("routes each model to its own provider (ADR 0010)", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(OPUS_FOR_EVERYONE);

    expect(await validate("anthropic/claude-opus-5.5")).toEqual({
      modelId: "anthropic/claude-opus-5.5",
      label: "Codenaya · Claude Opus 5.5",
      provider: "anthropic",
    });
    expect(await validate("x-ai/grok-4.7")).toEqual({
      modelId: "x-ai/grok-4.7",
      label: "Codenaya · Grok 4.7",
      provider: "openrouter",
    });
  });

  it("refuses only the routes whose provider has no key, never re-routing them", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.platform.mockReturnValue(OPUS_FOR_EVERYONE);

    await expect(validate("anthropic/claude-opus-5.5")).rejects.toMatchObject({
      status: 503,
      code: "ai_not_configured",
    });
    expect(await validate("x-ai/grok-4.7")).toMatchObject({ provider: "openrouter" });
  });

  it("runs the default for a hidden model", async () => {
    mocks.platform.mockReturnValue(ROUTED_SAVED);

    expect(await validate("z-ai/glm-5.3")).toMatchObject({ modelId: "google/gemini-3.8-flash" });
    expect(await validate("openai/gpt-5.4-mini")).toMatchObject({ modelId: "google/gemini-3.8-flash" });
  });

  it("refuses platform models with 503 ai_not_configured when the provider has no key", async () => {
    vi.stubEnv("NEXT_PUBLIC_AI_PROVIDER", "groq");
    vi.stubEnv("GROQ_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { rejected } = await requireModelChoice({ internalKey: "ik", userId: "user_1", model: undefined });
    expect(rejected?.status).toBe(503);
    const body = await rejected?.json();
    expect(body).toMatchObject({ code: "ai_not_configured" });
    // The user sees what to do; the variable name stays in the server log.
    expect(body.error).toContain("Settings → AI providers");
    expect(body.error).not.toContain("GROQ_API_KEY");

    // BYOK doesn't need the platform key.
    mocks.query.mockResolvedValue(openAiKey);
    expect(await validate({ keyId: "key_1", modelId: "gpt-5.6-luna" })).toMatchObject({
      keyId: "key_1",
    });
  });

  it("refuses a key the caller does not own with 403", async () => {
    mocks.query.mockResolvedValue(null);
    await expect(validate({ keyId: "key_other", modelId: "gpt-5.6-luna" })).rejects.toMatchObject({
      status: 403,
    });
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), {
      internalKey: "ik",
      keyId: "key_other",
      userId: "user_1",
    });
  });

  it("treats a malformed key id like a foreign one", async () => {
    mocks.query.mockRejectedValue(new Error("ArgumentValidationError"));
    await expect(validate({ keyId: "nope", modelId: "x" })).rejects.toMatchObject({ status: 403 });
  });

  it("refuses a model the key's provider does not offer with 400", async () => {
    mocks.query.mockResolvedValue(openAiKey);
    await expect(
      validate({ keyId: "key_1", modelId: "openai/gpt-5.6-luna" }),
    ).rejects.toMatchObject({ status: 400 });

    mocks.query.mockResolvedValue(customKey);
    await expect(validate({ keyId: "key_2", modelId: "gpt-5.6-luna" })).rejects.toBeInstanceOf(
      ModelChoiceError,
    );
  });

  it("accepts an owned key with one of its models, labelled for the run block", async () => {
    mocks.query.mockResolvedValue(openAiKey);
    expect(await validate({ keyId: "key_1", modelId: "gpt-5.6-luna" })).toEqual({
      keyId: "key_1",
      modelId: "gpt-5.6-luna",
      label: "OpenAI · GPT-5.6 Luna",
    });

    mocks.query.mockResolvedValue(customKey);
    expect(await validate({ keyId: "key_2", modelId: "llama-4-scout" })).toMatchObject({
      label: "Groq · llama-4-scout",
    });
  });

  it("with images, refuses a model that can't read them", async () => {
    const withImages = (model: Parameters<typeof validate>[0]) =>
      validateModelChoice({ internalKey: "ik", userId: "user_1", model, withImages: true });

    expect(await withImages("anthropic/claude-opus-5.5")).toMatchObject({
      modelId: "anthropic/claude-opus-5.5",
    });
    await expect(withImages("z-ai/glm-5.3")).rejects.toMatchObject({
      status: 400,
      message: "Codenaya · GLM 5.3 can't read images. Pick a vision model to send them.",
    });
    // Text-only messages may still use it.
    expect(await validate("z-ai/glm-5.3")).toMatchObject({ modelId: "z-ai/glm-5.3" });

    mocks.query.mockResolvedValue(openAiKey);
    expect(await withImages({ keyId: "key_1", modelId: "gpt-5.6-luna" })).toMatchObject({
      keyId: "key_1",
    });

    // Custom endpoints can't be checked, so they are trusted.
    mocks.query.mockResolvedValue(customKey);
    expect(await withImages({ keyId: "key_2", modelId: "llama-4-scout" })).toMatchObject({
      keyId: "key_2",
    });

    mocks.query.mockResolvedValue({ ...openAiKey, provider: "anthropic" as const });
    await expect(
      withImages({ keyId: "key_1", modelId: "claude-opus-5-5" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("maps refusals to JSON responses for routes", async () => {
    mocks.query.mockResolvedValue(null);
    const { rejected } = await requireModelChoice({
      internalKey: "ik",
      userId: "user_1",
      model: { keyId: "key_other", modelId: "gpt-5.6-luna" },
    });
    expect(rejected?.status).toBe(403);
    expect(await rejected?.json()).toEqual({ error: "AI provider key not found", code: "key_not_found" });
  });
});

describe("validateModelChoice: Auto (#322)", () => {
  const auto = (task?: Parameters<typeof validateModelChoice>[0]["task"], withImages = false) =>
    validateModelChoice({ internalKey: "ik", userId: "user_1", model: "auto", task, withImages });

  it("runs each task on its route model, labelled as Auto's pick", async () => {
    expect(await auto("edit")).toEqual({
      modelId: "openai/gpt-6-luna",
      label: "Auto · GPT-6 Luna",
      provider: "openrouter",
    });
    for (const task of ["plan", "build", "fix"] as const) {
      expect(await auto(task)).toMatchObject({ modelId: "anthropic/claude-sonnet-5.5" });
    }
    expect(await auto("vision", true)).toMatchObject({ modelId: "anthropic/claude-sonnet-5.5" });
    // No task (a new project's first prompt) is a build.
    expect(await auto()).toMatchObject({ label: "Auto · Claude Sonnet 5.5" });
  });

  it("is a platform choice only: a key's 'auto' model is refused as before", async () => {
    expect(isAutoChoice("auto")).toBe(true);
    expect(isAutoChoice({ modelId: "auto" })).toBe(true);
    expect(isAutoChoice({ keyId: "key_1", modelId: "auto" })).toBe(false);
    expect(isAutoChoice("openai/gpt-6-luna")).toBe(false);

    mocks.query.mockResolvedValue(openAiKey);
    await expect(
      validateModelChoice({ internalKey: "ik", userId: "user_1", model: { keyId: "key_1", modelId: "auto" } }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("never routes to a promo model, and needs no claim", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(ROUTED_SAVED);

    // Sonnet is promo-only here, and no other build route is listed: the default runs.
    expect(await auto("build")).toEqual({
      modelId: "google/gemini-3.8-flash",
      label: "Auto · Gemini 3.8 Flash",
      provider: "openrouter",
    });
    // `toEqual` above: no `promoKind`, so the send takes no promo run.
    expect(await auto("edit")).toMatchObject({ modelId: "google/gemini-3.8-flash" });
  });

  it("skips route models whose provider has no key instead of refusing", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    mocks.platform.mockReturnValue({
      ...ROUTED_SAVED,
      models: [
        ...OPUS_FOR_EVERYONE.models.map((model) => ({ ...model, access: "everyone" })),
        catalogModel("openai/gpt-6.1-sol", "GPT-6.1 Sol"),
      ],
    });

    expect(await auto("plan")).toMatchObject({ modelId: "openai/gpt-6.1-sol", label: "Auto · GPT-6.1 Sol" });
  });

  it("routes images only to a vision route model, refusing when there is none", async () => {
    mocks.platform.mockReturnValue({
      models: [
        catalogModel("anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", { vision: false }),
        catalogModel("google/gemini-3.8-flash", "Gemini 3.8 Flash"),
      ],
      defaultModelId: "anthropic/claude-sonnet-5.5",
      utilityModelId: "anthropic/claude-sonnet-5.5",
    });
    // Plan mode with images still needs a vision model.
    expect(await auto("plan", true)).toMatchObject({ modelId: "google/gemini-3.8-flash" });

    mocks.platform.mockReturnValue({
      models: [catalogModel("anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", { vision: false })],
      defaultModelId: "anthropic/claude-sonnet-5.5",
      utilityModelId: "anthropic/claude-sonnet-5.5",
    });
    await expect(auto("vision", true)).rejects.toMatchObject({
      message: AUTO_NO_VISION_MESSAGE,
      status: 400,
      code: "auto_no_vision_model",
    });
  });

  describe("with an admin pool", () => {
    const POOLED = {
      models: [
        catalogModel("cheap", "Cheap", { vision: false, pricing: { mode: "blended", usdPerMTok: 0.5 } }),
        catalogModel("seer", "Seer", { pricing: { mode: "blended", usdPerMTok: 3 } }),
        catalogModel("smart", "Smart", {
          vision: false,
          pricing: { mode: "split", inputUsdPerMTok: 4, outputUsdPerMTok: 20 },
        }),
        catalogModel("keyless", "Keyless", { provider: "anthropic", vision: false, pricing: { mode: "blended", usdPerMTok: 50 } }),
        catalogModel("anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", { pricing: { mode: "blended", usdPerMTok: 99 } }),
      ],
      defaultModelId: "anthropic/claude-sonnet-5.5",
      utilityModelId: "cheap",
      autoModelIds: ["cheap", "seer", "smart", "keyless", "removed"],
    };

    beforeEach(() => {
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      mocks.platform.mockReturnValue(POOLED);
    });

    it("runs builds, plans and fixes on its most capable model, edits on its cheapest", async () => {
      for (const task of ["plan", "build", "fix"] as const) {
        // Keyless costs more but has no provider key; the catalog default is outside the pool.
        expect(await auto(task)).toEqual({ modelId: "smart", label: "Auto · Smart", provider: "openrouter" });
      }
      expect(await auto("edit")).toMatchObject({ modelId: "cheap" });
    });

    it("sends images only to its vision models, whatever the task", async () => {
      expect(await auto("vision", true)).toMatchObject({ modelId: "seer" });
      expect(await auto("edit", true)).toMatchObject({ modelId: "seer" });
    });

    it("refuses images when it has no vision model, never using one outside it", async () => {
      mocks.platform.mockReturnValue({ ...POOLED, autoModelIds: ["cheap", "smart"] });

      await expect(auto("vision", true)).rejects.toMatchObject({ message: AUTO_NO_VISION_MESSAGE, status: 400 });
      expect(await auto("build")).toMatchObject({ modelId: "smart" });
    });

    it.each([
      ["hidden", { hidden: true }],
      ["promo", { access: "promo_unlimited" }],
      ["keyless", { provider: "anthropic" }],
    ])("refuses images when its only vision member is %s, never leaving the pool", async (_, gate) => {
      mocks.platform.mockReturnValue({
        ...POOLED,
        models: [...POOLED.models, catalogModel("google/gemini-3.8-flash", "Gemini 3.8 Flash"), catalogModel("only", "Only", gate)],
        autoModelIds: ["only"],
      });

      await expect(auto("vision", true)).rejects.toMatchObject({
        message: AUTO_NO_VISION_MESSAGE,
        status: 400,
        code: "auto_no_vision_model",
      });
      // Text sends fall back to the fixed routes, so Auto keeps working.
      expect(await auto("build")).toMatchObject({ modelId: "anthropic/claude-sonnet-5.5" });
    });

    it("keeps the fixed routes when it's empty or only lists models it can't use", async () => {
      for (const autoModelIds of [[], ["removed", "keyless"]]) {
        mocks.platform.mockReturnValue({ ...POOLED, autoModelIds });
        expect(await auto("build")).toMatchObject({ modelId: "anthropic/claude-sonnet-5.5" });
      }
    });
  });

  it("is refused like any platform model once credits are spent", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BEFORE_PROMO_ENDS);
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    const day = new Date(BEFORE_PROMO_ENDS).setUTCHours(0, 0, 0, 0);
    mocks.account.mockReturnValue({ plan: "free", periodStartsAt: day, periodUsed: 60, dayStartsAt: day, dayUsed: 60 });

    await expect(auto("edit")).rejects.toMatchObject({ status: 402, code: "insufficient_credits" });
    vi.useRealTimers();
  });
});

describe("validateModelChoice: promo models (ADR 0009)", () => {
  const validate = (model: string, withImages = false) =>
    validateModelChoice({ internalKey: "ik", userId: "user_1", model, withImages });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BEFORE_PROMO_ENDS);
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("accepts a claimant's promo model, taking the kind from its access, without taking a run", async () => {
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.query.mockResolvedValue({ opusRunsUsed: 3 });

    expect(await validate("anthropic/claude-opus-5.5")).toEqual({
      modelId: "anthropic/claude-opus-5.5",
      label: "Codenaya · Claude Opus 5.5",
      provider: "anthropic",
      promoKind: "opus",
    });
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { internalKey: "ik", userId: "user_1" });
    expect(mocks.mutation).not.toHaveBeenCalled();

    // Routes get the kind apart from what the message records.
    expect(
      await requireModelChoice({ internalKey: "ik", userId: "user_1", model: "anthropic/claude-sonnet-5.5" }),
    ).toEqual({
      runModel: {
        modelId: "anthropic/claude-sonnet-5.5",
        label: "Codenaya · Claude Sonnet 5.5",
        provider: "anthropic",
      },
      promoKind: "sonnet",
    });
  });

  it("lets a claimant with no counted runs left still run an unlimited promo model", async () => {
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.query.mockResolvedValue({ opusRunsUsed: 20 });

    expect(await validate("anthropic/claude-sonnet-5.5")).toMatchObject({ promoKind: "sonnet" });
  });

  it("refuses with the claim's reason instead of falling back", async () => {
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.query.mockResolvedValue({ opusRunsUsed: 20 });

    const { rejected } = await requireModelChoice({
      internalKey: "ik",
      userId: "user_1",
      model: "anthropic/claude-opus-5.5",
    });
    expect(rejected?.status).toBe(403);
    expect(await rejected?.json()).toMatchObject({
      code: "promo_opus_used_up",
      error: expect.stringContaining("Sonnet 5.5 is still free"),
    });

    mocks.query.mockResolvedValue(null);
    await expect(validate("anthropic/claude-sonnet-5.5")).rejects.toMatchObject({
      status: 403,
      code: "promo_not_claimed",
    });
  });

  it("refuses a claimant's promo model with promo_ended once the promotion ends", async () => {
    vi.setSystemTime(PROMO_ENDS_AT);
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.query.mockResolvedValue({ opusRunsUsed: 0 });

    await expect(validate("anthropic/claude-sonnet-5.5")).rejects.toMatchObject({
      status: 403,
      code: "promo_ended",
    });
  });

  it("checks images before reading the claim", async () => {
    mocks.platform.mockReturnValue(ROUTED_SAVED);

    await expect(validate("anthropic/claude-opus-5.5", true)).rejects.toMatchObject({ status: 400 });
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("needs no claim when the catalog offers the model to everyone", async () => {
    mocks.platform.mockReturnValue(OPUS_FOR_EVERYONE);
    expect(await validate("anthropic/claude-opus-5.5")).toMatchObject({
      modelId: "anthropic/claude-opus-5.5",
    });
    // Unenforced development still supports the env catalog.
    mocks.platform.mockReturnValue(null);
    expect(await validate("anthropic/claude-opus-5.5")).toMatchObject({ provider: "openrouter" });
    expect(mocks.query).not.toHaveBeenCalled();
  });
});

describe("validateModelChoice: credits (ADR 0011)", () => {
  const validate = (model: Parameters<typeof validateModelChoice>[0]["model"]) =>
    validateModelChoice({ internalKey: "ik", userId: "user_1", model });
  const now = BEFORE_PROMO_ENDS;
  const startOfDay = new Date(now).setUTCHours(0, 0, 0, 0);
  const startOfMonth = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
  const spentToday = { plan: "free", periodStartsAt: startOfMonth, periodUsed: 0, dayStartsAt: startOfDay, dayUsed: 60 };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([false, true])("Auto picks an affordable model before the gate (images: %s)", async (withImages) => {
    mocks.account.mockReturnValue({ ...spentToday, dayUsed: 55 }); // 5 left
    mocks.platform.mockReturnValue({
      models: [
        catalogModel("expensive", "Expensive", { pricing: { mode: "blended", usdPerMTok: 10 } }),
        catalogModel("cheap", "Cheap"),
      ],
      defaultModelId: "expensive", utilityModelId: "cheap", autoModelIds: ["expensive", "cheap"],
    });
    expect(await validateModelChoice({ internalKey: "ik", userId: "user_1", model: "auto", task: "build", withImages }))
      .toMatchObject({ modelId: "cheap", label: "Auto · Cheap" });
    // A direct choice still gets its own minimum, and turning enforcement off restores Auto's pick.
    await expect(validate("expensive")).rejects.toMatchObject({
      status: 402,
      code: "insufficient_credits",
      message: expect.stringMatching(/you have 5 left today\..*Pick a cheaper model/),
    });
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
    expect(await validate("auto")).toMatchObject({ modelId: "expensive" });
  });

  it.each([false, true])("Auto refuses only when no candidate fits (images: %s)", async (withImages) => {
    mocks.account.mockReturnValue({ ...spentToday, dayUsed: 56 }); // 4 left; cheapest needs 5
    mocks.platform.mockReturnValue({
      models: [catalogModel("expensive", "Expensive", { pricing: { mode: "blended", usdPerMTok: 10 } }), catalogModel("cheap", "Cheap")],
      defaultModelId: "expensive", utilityModelId: "cheap", autoModelIds: ["expensive", "cheap"],
    });
    await expect(validateModelChoice({ internalKey: "ik", userId: "user_1", model: "auto", withImages }))
      .rejects.toMatchObject({ status: 402, code: "insufficient_credits", message: expect.not.stringContaining("cheaper model") });
  });

  it("lets a spent account run while credit limits aren't enforced", async () => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
    mocks.account.mockReturnValue({ ...spentToday, periodUsed: 300, dayUsed: 0 });
    expect(await validate("x-ai/grok-4.7")).toMatchObject({ modelId: "x-ai/grok-4.7" });
  });

  it("refuses a platform model with 402 insufficient_credits once today's cap is spent", async () => {
    mocks.account.mockReturnValue(spentToday);

    const { rejected } = await requireModelChoice({ internalKey: "ik", userId: "user_1", model: "x-ai/grok-4.7" });
    expect(rejected?.status).toBe(402);
    expect(await rejected?.json()).toMatchObject({
      code: "insufficient_credits",
      error: expect.stringContaining("today's credit limit"),
    });

    mocks.account.mockReturnValue({ ...spentToday, periodUsed: 300, dayUsed: 0 });
    await expect(validate("x-ai/grok-4.7")).rejects.toMatchObject({
      status: 402,
      message: expect.stringContaining("Your monthly credits reset"),
    });
  });

  it("refuses spent promo runs while allowing the user’s own key", async () => {
    mocks.account.mockReturnValue(spentToday);
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.query.mockResolvedValue({ opusRunsUsed: 0 });
    await expect(validate("anthropic/claude-sonnet-5.5")).rejects.toMatchObject({ status: 402 });

    mocks.query.mockResolvedValue(openAiKey);
    expect(await validate({ keyId: "key_1", modelId: "gpt-5.6-luna" })).toMatchObject({ keyId: "key_1" });
  });

  it("refuses a run the credits left can't cover, and lets one through that they can (#643)", async () => {
    // One step on Sonnet 5.5's price is 12 credits.
    const priced = { pricing: { mode: "split", inputUsdPerMTok: 2, outputUsdPerMTok: 10 } };
    mocks.platform.mockReturnValue({ ...ROUTED_SAVED, models: [catalogModel("x-ai/grok-4.7", "Grok 4.7", priced)] });

    mocks.account.mockReturnValue({ ...spentToday, dayUsed: 53 });
    await expect(validate("x-ai/grok-4.7")).rejects.toMatchObject({ status: 402, code: "insufficient_credits" });

    mocks.account.mockReturnValue({ ...spentToday, dayUsed: 48 });
    expect(await validate("x-ai/grok-4.7")).toMatchObject({ modelId: "x-ai/grok-4.7" });

    mocks.account.mockReturnValue({ ...spentToday, dayUsed: 53 });
    mocks.query.mockResolvedValue(openAiKey);
    expect(await validate({ keyId: "key_1", modelId: "gpt-5.6-luna" })).toMatchObject({ keyId: "key_1" });
  });

  it("lets yesterday's spent cap run again", async () => {
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.account.mockReturnValue({ ...spentToday, dayStartsAt: startOfDay - 24 * 60 * 60 * 1000 });
    expect(await validate("x-ai/grok-4.7")).toMatchObject({ modelId: "x-ai/grok-4.7" });
  });
});

describe("takePromoRun (send routes, ADR 0009)", () => {
  const take = (promoKind?: "opus" | "sonnet") =>
    takePromoRun({ internalKey: "ik", userId: "user_1", promoKind });
  const args = { internalKey: "ik", userId: "user_1", kind: "opus" };

  it("takes nothing for a choice that isn't a promo model", async () => {
    await (await take()).promoRun?.refund();

    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("takes the run, and a refund gives back the same kind", async () => {
    mocks.mutation.mockResolvedValue(null);

    const { promoRun, rejected } = await take("opus");
    expect(rejected).toBeUndefined();
    await promoRun?.refund();

    expect(mocks.mutation).toHaveBeenNthCalledWith(1, expect.anything(), args);
    expect(mocks.mutation).toHaveBeenNthCalledWith(2, expect.anything(), args);
  });

  it("answers a lost race for the last run with the refusal", async () => {
    mocks.mutation.mockResolvedValue("opus_used_up");

    const { rejected } = await take("opus");
    expect(rejected?.status).toBe(403);
    expect(await rejected?.json()).toMatchObject({ code: "promo_opus_used_up" });
  });

  it("logs a failed refund instead of throwing over the route's response", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.mutation.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("Convex down"));

    const { promoRun } = await take("opus");
    await expect(promoRun?.refund()).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalled();
  });
});

describe("resolveRunModel (agent run)", () => {
  const resolve = (choice: { keyId?: string; modelId: string }) =>
    resolveRunModel({ internalKey: "ik", projectId: "p1" as never, choice });

  it("runs platform choices on the platform OpenRouter key", async () => {
    const run = await resolve({ modelId: "x-ai/grok-4.7" });

    expect(run.key).toBeUndefined();
    expect(target(run.coding(0.3))).toMatchObject({
      id: "x-ai/grok-4.7",
      authKey: "sk-or-platform",
    });
    expect(target(run.title(0)).url).toContain("openrouter.ai");
    expect(mocks.openProviderKey).not.toHaveBeenCalled();
  });

  it("runs platform choices on the env provider's key and models", async () => {
    vi.stubEnv("NEXT_PUBLIC_AI_PROVIDER", "groq");
    vi.stubEnv("GROQ_API_KEY", "gsk-platform");

    const run = await resolve({ modelId: "x-ai/grok-4.7" });

    expect(target(run.coding(0.3))).toMatchObject({
      id: "openai/gpt-oss-120b",
      authKey: "gsk-platform",
    });
    expect(target(run.coding()).url).toContain("api.groq.com/openai/v1");
    expect(target(run.title(0)).id).toBe("openai/gpt-oss-20b");
  });

  it("runs on the admin's saved catalog over the env", async () => {
    vi.stubEnv("GROQ_API_KEY", "gsk-platform");
    mocks.platform.mockReturnValue(GROQ_SAVED);

    const run = await resolve({ modelId: "x-ai/grok-4.7" });

    expect(target(run.coding(0.3))).toMatchObject({
      id: "llama-3.3-70b-versatile",
      authKey: "gsk-platform",
    });
    expect(target(run.coding()).url).toContain("api.groq.com/openai/v1");
  });

  it("runs each model on its route's provider, key and model id", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(OPUS_FOR_EVERYONE);

    const opus = await resolve({ modelId: "anthropic/claude-opus-5.5" });
    expect(target(opus.coding(0.3))).toMatchObject({ id: "claude-opus-5-5", authKey: "sk-ant-platform" });
    expect(target(opus.coding()).url).toContain("api.anthropic.com");

    const grok = await resolve({ modelId: "x-ai/grok-4.7" });
    expect(target(grok.coding(0.3))).toMatchObject({ id: "x-ai/grok-4.7", authKey: "sk-or-platform" });
    expect(target(grok.coding()).url).toContain("openrouter.ai");

    // Hidden models run the default.
    const hidden = await resolve({ modelId: "z-ai/glm-5.3" });
    expect(target(hidden.coding()).id).toBe("google/gemini-3.8-flash");
  });

  it("writes titles on the utility model's route, else on the run's own", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(OPUS_FOR_EVERYONE);

    const run = await resolve({ modelId: "anthropic/claude-opus-5.5" });
    expect(target(run.title(0))).toMatchObject({ id: "openai/gpt-5.4-mini", authKey: "sk-or-platform" });

    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const withoutUtilityKey = await resolve({ modelId: "anthropic/claude-opus-5.5" });
    expect(target(withoutUtilityKey.title(0))).toMatchObject({
      id: "claude-opus-5-5",
      authKey: "sk-ant-platform",
    });
  });

  it("ends the run when its route has no key, while other routes run", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.platform.mockReturnValue(OPUS_FOR_EVERYONE);

    await expect(resolve({ modelId: "anthropic/claude-opus-5.5" })).rejects.toBeInstanceOf(
      ProviderKeyError,
    );
    expect(target((await resolve({ modelId: "x-ai/grok-4.7" })).coding()).id).toBe("x-ai/grok-4.7");
  });

  it("meters platform runs at the catalog's prices, promo runs as promo, BYOK as byok", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    expect((await resolve({ modelId: "x-ai/grok-4.7" })).metering).toEqual({
      source: "platform",
      coding: { mode: "blended", usdPerMTok: 1 },
      title: { mode: "blended", usdPerMTok: 1 },
    });

    mocks.query.mockResolvedValue(true);
    expect((await resolve({ modelId: "anthropic/claude-sonnet-5.5" })).metering.source).toBe("promo");

    // The env catalog has no prices: tokens are recorded at $0.
    mocks.platform.mockReturnValue(null);
    expect((await resolve({ modelId: "x-ai/grok-4.7" })).metering).toEqual({
      source: "platform",
      coding: undefined,
      title: undefined,
    });

    mocks.query.mockResolvedValue(openAiKey);
    expect((await resolve({ keyId: "key_1", modelId: "gpt-5.6-luna" })).metering).toEqual({ source: "byok" });
  });

  it("runs a promo model for a project whose owner claimed", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.query.mockResolvedValue(true);

    const choice = { modelId: "anthropic/claude-sonnet-5.5" };
    expect(await runStartRefusal({ internalKey: "ik", projectId: "p1" as never, choice })).toBeNull();
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { internalKey: "ik", projectId: "p1" });

    const run = await resolve(choice);
    expect(target(run.coding(0.3)).id).toBe("claude-sonnet-5-5");
  });

  it("refuses a promo run with a clear reply when the owner hasn't claimed", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    mocks.query.mockResolvedValue(false);

    const run = { internalKey: "ik", projectId: "p1" as never };
    expect(await runStartRefusal({ ...run, choice: { modelId: "anthropic/claude-opus-5.5" } })).toBe(PROMO_REFUSAL_MESSAGES.not_claimed);
    const error = await requireRunAllowed({ ...run, source: "promo" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderKeyError);
    expect((error as Error).message).toBe(PROMO_REFUSAL_MESSAGES.not_claimed);
  });

  it("ends a platform run with a clear reply when the provider has no key", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const error = await resolve({ modelId: "x-ai/grok-4.7" }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderKeyError);
    expect((error as Error).message).toMatch(/isn't available right now/);
  });

  it("builds BYOK models on the user's key and provider, title on its cheap model", async () => {
    mocks.query.mockResolvedValue(openAiKey);
    const run = await resolve({ keyId: "key_1", modelId: "gpt-6.1-sol" });

    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), {
      internalKey: "ik",
      keyId: "key_1",
      projectId: "p1",
    });
    expect(run.key).toEqual({ _id: "key_1", userId: "user_1", provider: "openai", label: "Work key" });
    // The summary carries no key material.
    expect(JSON.stringify(run.key)).not.toContain(SECRET);
    expect(target(run.coding(0.3))).toMatchObject({
      id: "gpt-6.1-sol",
      authKey: SECRET,
    });
    expect(target(run.coding()).url).toContain("api.openai.com");
    expect(target(run.title(0)).id).toBe("gpt-6-luna");
  });

  it("uses a custom endpoint's base URL and first model for titles", async () => {
    mocks.query.mockResolvedValue(customKey);
    const run = await resolve({ keyId: "key_2", modelId: "llama-4-scout" });

    expect(target(run.coding()).url).toContain("api.groq.test");
    expect(target(run.title()).id).toBe("llama-4-scout");
  });

  it("refuses a custom endpoint whose host now resolves to a private address", async () => {
    mocks.query.mockResolvedValue(customKey);
    mocks.lookup.mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);

    const error = await resolve({ keyId: "key_2", modelId: "llama-4-scout" }).catch((e) => e);

    expect(error).toBeInstanceOf(ProviderKeyError);
    expect(error.message).toContain("link-local (cloud metadata) address is not allowed. Update it");
    expect(mocks.lookup).toHaveBeenCalledWith("api.groq.test", expect.anything());
    // Refused before the key is unsealed, so no request can carry it.
    expect(mocks.openProviderKey).not.toHaveBeenCalled();
  });

  it.each([
    ["a key not owned by the project owner (or deleted)", null, "llama-4-scout"],
    ["a key marked invalid", { ...customKey, status: "invalid" }, "llama-4-scout"],
    ["a model the key no longer offers", customKey, "gpt-5.6-luna"],
  ])("fails with a settings link, no platform fallback, for %s", async (_, row, modelId) => {
    mocks.query.mockResolvedValue(row);

    const error = await resolve({ keyId: "key_2", modelId }).catch((e) => e);

    expect(error).toBeInstanceOf(ProviderKeyError);
    expect(error.message).toContain("(/settings/ai-providers)");
    expect(mocks.openProviderKey).not.toHaveBeenCalled();
  });
});

describe("isProviderKeyRejection", () => {
  it.each([
    new Error("Incorrect API key provided: sk-abc***"),
    new Error("invalid x-api-key"),
    new Error("No auth credentials found"),
    new Error("Insufficient credits. Add more using https://openrouter.ai/credits"),
    new Error("You exceeded your current quota, please check your plan"),
    new Error("Your credit balance is too low to access the Anthropic API."),
    new Error("This request requires more credits, or fewer max_tokens."),
    { message: "step failed", cause: { status: 401 } },
    { error: { message: "Request failed with status 402" } },
  ])("treats %o as the key's fault", (error) => {
    expect(isProviderKeyRejection(error)).toBe(true);
  });

  it.each([
    new Error("Rate limit reached for requests"),
    new Error("The server had an error while processing your request"),
    new Error("fetch failed"),
    undefined,
  ])("leaves %o to the normal failure path", (error) => {
    expect(isProviderKeyRejection(error)).toBe(false);
  });
});

describe("validateModelChoice: spend limits (ADR 0012)", () => {
  const monthly = { perUserUsd: 1, totalUsd: 100, resets: "monthly" as const };
  // Pinned so the promo model case doesn't expire with the promotion.
  const now = BEFORE_PROMO_ENDS;
  const thisMonth = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
  const limited = {
    ...ROUTED_SAVED,
    models: ROUTED_SAVED.models.map((model) =>
      model.id === "x-ai/grok-4.7" || model.id === "anthropic/claude-opus-5.5"
        ? { ...model, spendLimit: monthly }
        : model,
    ),
  };
  const spent = (user: number, total: number) => ({
    user: { periodStartsAt: thisMonth, spentUsd: user },
    total: { periodStartsAt: thisMonth, spentUsd: total },
  });
  const answer = (spend: ReturnType<typeof spent>) =>
    mocks.query.mockImplementation(async (ref) => {
      const name = getFunctionName(ref);
      if (name === "modelSpend:getForServer") return spend;
      if (name === "promoClaims:getForServer") return { opusRunsUsed: 0 };
      return null;
    });
  const validate = (model: string) => validateModelChoice({ internalKey: "ik", userId: "user_1", model });

  beforeEach(() => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    mocks.platform.mockReturnValue(limited);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs a limited model under both caps, and asks for that model's spend", async () => {
    answer(spent(0.5, 50));
    expect(await validate("x-ai/grok-4.7")).toMatchObject({ modelId: "x-ai/grok-4.7" });
    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), {
      internalKey: "ik",
      userId: "user_1",
      modelId: "x-ai/grok-4.7",
    });
  });

  it("refuses with 402 model_limit_reached at the user's cap", async () => {
    answer(spent(1, 50));
    await expect(validate("x-ai/grok-4.7")).rejects.toMatchObject({
      status: 402,
      code: "model_limit_reached",
      message: expect.stringContaining("your Grok 4.7 allowance this month"),
    });
  });

  it("refuses a promo model at the site-wide cap, claim or not", async () => {
    answer(spent(0, 100));
    await expect(validate("anthropic/claude-opus-5.5")).rejects.toMatchObject({
      code: "model_limit_reached",
      message: expect.stringContaining("Claude Opus 5.5 has reached its usage limit"),
    });
  });

  it("routes Auto around a model at its limit to the pool's next pick", async () => {
    mocks.platform.mockReturnValue({
      ...limited,
      models: limited.models.map((model) =>
        model.id === "x-ai/grok-4.7" ? { ...model, pricing: { mode: "blended", usdPerMTok: 5 } } : model,
      ),
      autoModelIds: ["x-ai/grok-4.7", "google/gemini-3.8-flash"],
    });
    const auto = () => validateModelChoice({ internalKey: "ik", userId: "user_1", model: "auto" });

    answer(spent(0.5, 50));
    expect(await auto()).toMatchObject({ modelId: "x-ai/grok-4.7" });
    answer(spent(1, 50));
    expect(await auto()).toMatchObject({ modelId: "google/gemini-3.8-flash", label: "Auto · Gemini 3.8 Flash" });
  });

  it("refuses an Auto image send with 402 when its only vision model is at its limit", async () => {
    mocks.platform.mockReturnValue({ ...limited, autoModelIds: ["x-ai/grok-4.7"] });
    answer(spent(1, 50));
    await expect(
      validateModelChoice({ internalKey: "ik", userId: "user_1", model: "auto", withImages: true }),
    ).rejects.toMatchObject({
      status: 402,
      code: "model_limit_reached",
      message: expect.stringContaining("your Grok 4.7 allowance this month"),
    });
  });

  it("never reads spend for a model without a limit", async () => {
    answer(spent(1_000, 1_000));
    await validate("google/gemini-3.8-flash");
    expect(mocks.query.mock.calls.map(([ref]) => getFunctionName(ref))).not.toContain("modelSpend:getForServer");
  });
});

describe("resolveWorkerModel (swarm worker)", () => {
  const resolve = (choice: { keyId?: string; modelId: string }) =>
    resolveWorkerModel({ internalKey: "ik", projectId: "p1" as never, choice });

  it("runs platform workers on Haiku, even a hidden utility entry, at its price", async () => {
    mocks.platform.mockReturnValue({
      ...ROUTED_SAVED,
      models: [
        ...ROUTED_SAVED.models,
        catalogModel("anthropic/claude-haiku-5.5", "Claude Haiku 5.5", {
          hidden: true,
          pricing: { mode: "blended", usdPerMTok: 2 },
        }),
      ],
    });
    const run = await resolve({ modelId: "x-ai/grok-4.7" });
    expect(target(run.coding(0.3))).toMatchObject({ id: "anthropic/claude-haiku-5.5", authKey: "sk-or-platform" });
    expect(run.metering.coding).toEqual({ mode: "blended", usdPerMTok: 2 });
    expect(run.codingModel.id).toBe("anthropic/claude-haiku-5.5");
  });

  it("runs on the run's model when the catalog has no Haiku", async () => {
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    const run = await resolve({ modelId: "x-ai/grok-4.7" });
    expect(target(run.coding()).id).toBe("x-ai/grok-4.7");
    expect(run.codingModel.id).toBe("x-ai/grok-4.7");
  });

  it("runs BYOK workers on the key's Haiku, else on the run's model (a custom endpoint)", async () => {
    mocks.query.mockResolvedValue({ ...openAiKey, provider: "anthropic" });
    const run = await resolve({ keyId: "key_1", modelId: "claude-opus-5-5" });
    expect(target(run.coding()).id).toBe("claude-haiku-5-5");
    expect(run.codingModel).toEqual({ id: "claude-haiku-5-5", label: "Anthropic · Claude Haiku 5.5" });

    mocks.query.mockResolvedValue(customKey);
    expect(target((await resolve({ keyId: "key_2", modelId: "llama-4-scout" })).coding()).id).toBe("llama-4-scout");
  });

  it("runs sub-orchestrators on Sonnet, platform and BYOK alike", async () => {
    const resolveSub = (choice: { keyId?: string; modelId: string }) =>
      resolveWorkerModel({ internalKey: "ik", projectId: "p1" as never, choice, role: "sub-orchestrator" });
    // ROUTED_SAVED's Sonnet is promo-only: without a claim to check, the run's model it is.
    mocks.platform.mockReturnValue(ROUTED_SAVED);
    expect(target((await resolveSub({ modelId: "x-ai/grok-4.7" })).coding()).id).toBe("x-ai/grok-4.7");
    mocks.platform.mockReturnValue({
      ...ROUTED_SAVED,
      models: [
        ...ROUTED_SAVED.models.filter((m) => m.id !== "anthropic/claude-sonnet-5.5"),
        catalogModel("anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5", { hidden: true }),
      ],
    });
    expect(target((await resolveSub({ modelId: "x-ai/grok-4.7" })).coding()).id).toBe("anthropic/claude-sonnet-5.5");

    mocks.query.mockResolvedValue({ ...openAiKey, provider: "anthropic" });
    expect(target((await resolveSub({ keyId: "key_1", modelId: "claude-opus-5-5" })).coding()).id).toBe("claude-sonnet-5-5");
  });
});

describe("enforced platform pricing", () => {
  beforeEach(() => vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true"));
  it("rejects unpriced env routes but maps zero balance to 402 first", async () => {
    await expect(validateModelChoice({ internalKey: "ik", userId: "user_1", model: "auto" }))
      .rejects.toMatchObject({ status: 503, code: "model_pricing_unavailable" });
    const now = new Date();
    mocks.account.mockReturnValue({ plan: "free", periodStartsAt: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), periodUsed: 20,
      dayStartsAt: now.setUTCHours(0, 0, 0, 0), dayUsed: 20 });
    await expect(validateModelChoice({ internalKey: "ik", userId: "user_1", model: "auto" }))
      .rejects.toMatchObject({ status: 402, code: "insufficient_credits" });
  });
  it("permits a real priced-zero model and falls back from an unpriced title route", async () => {
    mocks.platform.mockReturnValue({ models: [catalogModel("free", "Free", { pricing: { mode: "blended", usdPerMTok: 0 } }),
      catalogModel("utility", "Utility", { pricing: undefined })], defaultModelId: "free", utilityModelId: "utility" });
    expect(await validateModelChoice({ internalKey: "ik", userId: "user_1", model: "free" })).toMatchObject({ modelId: "free" });
    const run = await resolveRunModel({ internalKey: "ik", projectId: "p1" as Id<"projects">, choice: { modelId: "free" } });
    expect(run.metering).toMatchObject({ coding: { usdPerMTok: 0 }, title: { usdPerMTok: 0 } });
  });
});

describe("plan models (stage 11c)", () => {
  const GROK = "x-ai/grok-4.7";
  const HAIKU = "anthropic/claude-haiku-5.5";
  const DEFAULT = ROUTED_SAVED.defaultModelId;
  // Auto's pool leaves the default out, and the workers' Haiku is hidden.
  const catalog = {
    ...ROUTED_SAVED,
    models: [...ROUTED_SAVED.models, catalogModel(HAIKU, "Claude Haiku 5.5", { hidden: true })],
    autoModelIds: [GROK],
  };
  const validate = (model: string, withImages = false) =>
    validateModelChoice({ internalKey: "ik", userId: "user_1", model, withImages });
  const args = (modelId: string) => ({ internalKey: "ik", projectId: "p1" as never, choice: { modelId } });
  const on = (plan: "free" | "pro") => mocks.entitlement.mockReturnValue({ plan, platformAllowed: true, reason: null, creditsLeft: 20, dayLeft: null });

  beforeEach(() => {
    mocks.platform.mockReturnValue(catalog);
    vi.stubEnv("CODENAYA_BILLING_ENABLED", "true");
  });

  it.each([["free", ""], ["pro", "true"]] as const)("changes nothing for %s with rollout '%s'", async (plan, rollout) => {
    vi.stubEnv("CODENAYA_BILLING_ENABLED", rollout);
    on(plan);
    expect(await validate(GROK)).toMatchObject({ modelId: GROK });
    expect(await validate("auto")).toMatchObject({ modelId: GROK, label: "Auto · Grok 4.7" });
    expect(await validate("auto", true)).toMatchObject({ modelId: GROK });
    expect(await validate("unknown")).toMatchObject({ modelId: DEFAULT });
    expect((await resolveRunModel(args(GROK))).codingModel.id).toBe(GROK);
    expect((await resolveWorkerModel(args(GROK))).codingModel.id).toBe(HAIKU);
  });

  it("gives Free only the default: explicit, Auto, vision and fallback picks", async () => {
    on("free");
    await expect(validate(GROK)).rejects.toMatchObject({ status: 403, code: "plan_model_unavailable" });
    for (const model of ["auto", "unknown", "z-ai/glm-5.3", DEFAULT]) {
      expect(await validate(model)).toMatchObject({ modelId: DEFAULT });
    }
    expect(await validate("auto", true)).toMatchObject({ modelId: DEFAULT, label: "Auto · Gemini 3.8 Flash" });
  });

  it("never sends Free's images to another model when the default can't read them", async () => {
    on("free");
    mocks.platform.mockReturnValue({ ...catalog, models: catalog.models.map((m) => (m.id === DEFAULT ? { ...m, vision: false } : m)) });
    await expect(validate("auto", true)).rejects.toMatchObject({ status: 400, code: "auto_no_vision_model" });
  });

  it("checks again at run start; workers run the run's model, titles keep the utility model", async () => {
    on("free");
    expect(await runStartRefusal(args(GROK))).toMatch(/isn't available on your plan/);
    expect(await runStartRefusal(args(DEFAULT))).toBeNull();
    for (const role of ["worker", "sub-orchestrator"] as const) {
      expect((await resolveWorkerModel({ ...args(DEFAULT), role })).codingModel.id).toBe(DEFAULT);
      // Admitted while on Pro: its new tasks stay on its model, never on another one the plan leaves out.
      expect((await resolveWorkerModel({ ...args(GROK), role })).codingModel.id).toBe(GROK);
    }
    expect(target((await resolveRunModel(args(DEFAULT))).title(0)).id).toBe(ROUTED_SAVED.utilityModelId);
  });

  it("leaves promo models to their claim", async () => {
    on("free");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.query.mockResolvedValue(null);
    await expect(validate("anthropic/claude-sonnet-5.5")).rejects.toMatchObject({ code: "promo_not_claimed" });
    expect(await runStartRefusal(args("anthropic/claude-sonnet-5.5"))).toBe(PROMO_REFUSAL_MESSAGES.not_claimed);
    mocks.query.mockResolvedValue(true);
    expect(await runStartRefusal(args("anthropic/claude-sonnet-5.5"))).toBeNull();
    expect((await resolveRunModel(args("anthropic/claude-sonnet-5.5"))).metering.source).toBe("promo");
  });
});

describe("holds and deletion, with credit limits off (stage 11c)", () => {
  const PROMO = "anthropic/claude-sonnet-5.5";
  const BYOK = { keyId: "key_1", modelId: "gpt-6.1-sol" };
  const validate = (model: Parameters<typeof validateModelChoice>[0]["model"]) =>
    validateModelChoice({ internalKey: "ik", userId: "user_1", model });
  const run = { internalKey: "ik", projectId: "p1" as never };
  const startRefusal = (choice: { keyId?: string; modelId: string }) => runStartRefusal({ ...run, choice });
  const refused = (reason: "on_hold" | "deleted" | null) =>
    mocks.entitlement.mockReturnValue({ plan: "free", platformAllowed: false, reason, creditsLeft: 0, dayLeft: null });

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-platform");
    mocks.platform.mockReturnValue(ROUTED_SAVED);
  });

  // null: inconsistent paid markers, which carry no reason.
  it.each(["on_hold", "deleted", null] as const)("refuses platform and promo sends and runs (%s)", async (reason) => {
    refused(reason);
    mocks.query.mockResolvedValue({ opusRunsUsed: 0 });
    for (const [modelId, source] of [["x-ai/grok-4.7", "platform"], [PROMO, "promo"]] as const) {
      await expect(validate(modelId)).rejects.toMatchObject({ status: 402, code: "insufficient_credits" });
      expect(await startRefusal({ modelId })).toBe(PLATFORM_UNAVAILABLE_MESSAGE);
      await expect(requireRunAllowed({ ...run, source })).rejects.toMatchObject({ status: 402, code: "insufficient_credits" });
    }
  });

  it("lets the user's own key run through a hold, but not a deletion", async () => {
    mocks.query.mockResolvedValue(openAiKey);
    refused("on_hold");
    expect(await validate(BYOK)).toMatchObject({ keyId: "key_1" });
    expect(await startRefusal(BYOK)).toBeNull();
    await requireRunAllowed({ ...run, source: "byok" });

    mocks.openProviderKey.mockClear();
    refused("deleted");
    await expect(validate(BYOK)).rejects.toMatchObject({ status: 403 });
    expect(await startRefusal(BYOK)).toBe("This account has been deleted.");
    await expect(requireRunAllowed({ ...run, source: "byok" })).rejects.toBeInstanceOf(ModelChoiceError);
    expect(mocks.openProviderKey).not.toHaveBeenCalled();
  });

  it("reads the project owner's entitlement at run start, and refuses a project that is gone", async () => {
    expect(await startRefusal({ modelId: "x-ai/grok-4.7" })).toBeNull();
    expect(mocks.project).toHaveBeenCalledWith({ internalKey: "ik", projectId: "p1" });
    expect(mocks.entitlement).toHaveBeenCalledWith({ internalKey: "ik", userId: "real_owner", requireConsistentMode: true });
    for (const project of [null, { ownerId: "real_owner", deletingAt: 1 }]) {
      mocks.project.mockResolvedValue(project);
      expect(await startRefusal({ modelId: "x-ai/grok-4.7" })).toBe("Project not found");
      await expect(requireRunAllowed({ ...run, source: "platform" })).rejects.toThrow("Project not found");
    }
  });

  it("builds no provider when the entitlement can't be read", async () => {
    mocks.query.mockResolvedValue(openAiKey);
    mocks.entitlement.mockImplementation(() => {
      throw new Error("Policy unavailable");
    });
    for (const choice of [{ modelId: "x-ai/grok-4.7" }, BYOK]) {
      await expect(validate(choice)).rejects.toThrow("Policy unavailable");
      // Thrown, not a refusal: the start step retries it.
      await expect(startRefusal(choice)).rejects.toThrow("Policy unavailable");
    }
    expect(mocks.openProviderKey).not.toHaveBeenCalled();
  });
});
