// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { resetSecretSealer } from "@/features/integrations/server/crypto";
import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";

import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const ALICE = "user_alice";
const BOB = "user_bob";
const INTERNAL_KEY = "test-internal-key";

const SEALED = {
  secretRef: "ref-1",
  kekProvider: "local",
  kekKeyId: "k1",
  wrappedDek: "dek",
  ciphertext: "ct",
  iv: "iv",
  authTag: "tag",
};

const SUMMARY_KEYS = [
  "_id",
  "provider",
  "label",
  "baseUrl",
  "modelIds",
  "maskedPreview",
  "fingerprint",
  "status",
  "lastTestedAt",
];

const setup = () => convexTest(schema, modules);
type TestConvex = ReturnType<typeof setup>;

const createKey = (
  t: TestConvex,
  userId: string,
  overrides: Partial<Parameters<typeof t.mutation<typeof api.system.createAiProviderKey>>[1]> = {},
) =>
  t.mutation(api.system.createAiProviderKey, {
    internalKey: INTERNAL_KEY,
    userId,
    provider: "openai",
    label: "Work key",
    maskedPreview: "••••1234",
    ...SEALED,
    ...overrides,
  });

const as = (t: TestConvex, userId: string) => t.withIdentity({ subject: userId });

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("aiProviders", () => {
  test("list returns only the allowlisted fields, never sealed material", async () => {
    const t = setup();
    await createKey(t, ALICE, {
      provider: "custom",
      baseUrl: "https://llm.example.com/v1",
      modelIds: ["llama-4"],
      fingerprint: "0123456789ab",
    });
    await createKey(t, BOB);

    const keys = await as(t, ALICE).query(api.aiProviders.list, {});
    expect(keys).toHaveLength(1);
    expect(Object.keys(keys[0]).sort()).toEqual([...SUMMARY_KEYS].sort());
    expect(keys[0]).toMatchObject({
      provider: "custom",
      maskedPreview: "••••1234",
      status: "active",
    });
    const serialized = JSON.stringify(keys);
    for (const field of ["ciphertext", "wrappedDek", "secretRef", "authTag", "userId"]) {
      expect(serialized).not.toContain(field);
    }
  });

  test("a sealed key's plaintext is neither stored nor returned (#614)", async () => {
    const t = setup();
    const plaintext = "sk-test-not-a-real-key-1234";
    // A throwaway KEK, so the row holds real sealed output, not a fixture.
    vi.stubEnv("CODENAYA_LOCAL_KEK", "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=");
    resetSecretSealer();
    const sealed = await sealProviderKey(plaintext);
    await createKey(t, ALICE, sealed);

    const stored = await t.run((ctx) => ctx.db.query("aiProviderKeys").first());
    expect(stored?.fingerprint).toMatch(/^[0-9a-f]{12}$/);

    const alice = as(t, ALICE);
    const responses = await Promise.all([
      alice.query(api.aiProviders.list, {}),
      alice.query(api.aiProviders.getPreferences, {}),
    ]);
    expect(responses[0][0].fingerprint).toBe(stored?.fingerprint);
    // Everything but the last four, which maskedPreview shows by design.
    const hidden = plaintext.slice(0, -4);
    expect(JSON.stringify(stored)).not.toContain(hidden);
    expect(JSON.stringify(responses)).not.toContain(hidden);
    resetSecretSealer();
  });

  test("requires a signed-in user", async () => {
    const t = setup();
    await expect(t.query(api.aiProviders.list, {})).rejects.toThrow(/Unauthorized/);
  });

  test("system functions require the internal key", async () => {
    const t = setup();
    await expect(createKey(t, ALICE, { internalKey: "wrong" })).rejects.toThrow();
  });

  test("setPreferences accepts only owned keys and that provider's models", async () => {
    const t = setup();
    const aliceKey = await createKey(t, ALICE);
    const bobKey = await createKey(t, BOB);
    const alice = as(t, ALICE);

    expect(await alice.query(api.aiProviders.getPreferences, {})).toEqual({
      defaultKeyId: null,
      defaultModelId: "openai/gpt-5.6-luna",
    });

    await expect(
      alice.mutation(api.aiProviders.setPreferences, {
        defaultKeyId: bobKey,
        defaultModelId: "gpt-5.6-luna",
      }),
    ).rejects.toThrow(/not found/);
    await expect(
      alice.mutation(api.aiProviders.setPreferences, {
        defaultKeyId: aliceKey,
        defaultModelId: "claude-opus-5-5",
      }),
    ).rejects.toThrow(/not available/);
    // Platform ids depend on the Next env provider, so any bounded id is kept;
    // the route and the run fall back to the default for an unlisted one.
    await alice.mutation(api.aiProviders.setPreferences, { defaultModelId: "claude-opus-5-5" });
    await expect(
      alice.mutation(api.aiProviders.setPreferences, { defaultModelId: "" }),
    ).rejects.toThrow(/not available/);
    await expect(
      alice.mutation(api.aiProviders.setPreferences, { defaultModelId: "x".repeat(201) }),
    ).rejects.toThrow(/not available/);

    await alice.mutation(api.aiProviders.setPreferences, {
      defaultKeyId: aliceKey,
      defaultModelId: "gpt-5.6-luna",
    });
    expect(await alice.query(api.aiProviders.getPreferences, {})).toEqual({
      defaultKeyId: aliceKey,
      defaultModelId: "gpt-5.6-luna",
    });
  });

  test("remove deletes only owned keys and resets a default that used it", async () => {
    const t = setup();
    const aliceKey = await createKey(t, ALICE);
    const bobKey = await createKey(t, BOB);
    const alice = as(t, ALICE);

    await expect(
      alice.mutation(api.aiProviders.remove, { keyId: bobKey }),
    ).rejects.toThrow(/not found/);

    await alice.mutation(api.aiProviders.setPreferences, {
      defaultKeyId: aliceKey,
      defaultModelId: "gpt-5.6-luna",
    });
    await alice.mutation(api.aiProviders.remove, { keyId: aliceKey });

    expect(await alice.query(api.aiProviders.list, {})).toEqual([]);
    expect(await alice.query(api.aiProviders.getPreferences, {})).toEqual({
      defaultKeyId: null,
      defaultModelId: "openai/gpt-5.6-luna",
    });
    expect(await as(t, BOB).query(api.aiProviders.list, {})).toHaveLength(1);
  });

  test("the default key read follows the user's preferences", async () => {
    const t = setup();
    const aliceKey = await createKey(t, ALICE);
    const defaultFor = (userId: string, internalKey = INTERNAL_KEY) =>
      t.query(api.system.getDefaultAiProviderKey, { internalKey, userId });

    // No preferences, or a platform default: no key.
    expect(await defaultFor(ALICE)).toBeNull();
    await as(t, ALICE).mutation(api.aiProviders.setPreferences, {
      defaultModelId: "openai/gpt-5.6-luna",
    });
    expect(await defaultFor(ALICE)).toBeNull();

    await as(t, ALICE).mutation(api.aiProviders.setPreferences, {
      defaultKeyId: aliceKey,
      defaultModelId: "gpt-5.6-luna",
    });
    const result = await defaultFor(ALICE);
    expect(result?.modelId).toBe("gpt-5.6-luna");
    expect(result?.key?._id).toBe(aliceKey);
    expect(result?.key?.ciphertext).toBe("ct");

    expect(await defaultFor(BOB)).toBeNull();
    await expect(defaultFor(ALICE, "wrong")).rejects.toThrow();

    // Deleting the key resets the default to the platform.
    await as(t, ALICE).mutation(api.aiProviders.remove, { keyId: aliceKey });
    expect(await defaultFor(ALICE)).toBeNull();
  });

  test("sealed reads are scoped to the key owner", async () => {
    const t = setup();
    const aliceKey = await createKey(t, ALICE);
    const [aliceProject, bobProject] = await t.run(async (ctx) => [
      await ctx.db.insert("projects", { name: "a", ownerId: ALICE, updatedAt: 0 }),
      await ctx.db.insert("projects", { name: "b", ownerId: BOB, updatedAt: 0 }),
    ]);

    const forRun = (projectId: typeof aliceProject) =>
      t.query(api.system.getAiProviderKeyForRun, {
        internalKey: INTERNAL_KEY,
        keyId: aliceKey,
        projectId,
      });
    expect(((await forRun(aliceProject)) as Doc<"aiProviderKeys">).ciphertext).toBe("ct");
    expect(await forRun(bobProject)).toBeNull();

    const forUser = (userId: string) =>
      t.query(api.system.getAiProviderKeyForUser, {
        internalKey: INTERNAL_KEY,
        keyId: aliceKey,
        userId,
      });
    expect(await forUser(ALICE)).not.toBeNull();
    expect(await forUser(BOB)).toBeNull();

    await expect(
      t.mutation(api.system.updateAiProviderKeyStatus, {
        internalKey: INTERNAL_KEY,
        keyId: aliceKey,
        userId: BOB,
        status: "invalid",
      }),
    ).rejects.toThrow(/not found/);

    await t.mutation(api.system.updateAiProviderKeyStatus, {
      internalKey: INTERNAL_KEY,
      keyId: aliceKey,
      userId: ALICE,
      status: "invalid",
      statusMessage: "OpenAI rejected the API key.",
    });
    expect(await as(t, ALICE).query(api.aiProviders.list, {})).toMatchObject([
      { status: "invalid" },
    ]);
  });

  test("agent runs record the model on the message and mark the key used", async () => {
    const t = setup();
    const keyId = await createKey(t, ALICE);
    const { projectId, conversationId } = await t.mutation(
      api.system.createProjectWithConversation,
      { internalKey: INTERNAL_KEY, projectName: "p", conversationTitle: "New", ownerId: ALICE, source: "dashboard" },
    );

    const runModel = { keyId, modelId: "gpt-5.6-luna", label: "OpenAI · GPT-5.6 Luna" };
    const messageId = await t.mutation(api.system.createMessage, {
      internalKey: INTERNAL_KEY,
      conversationId,
      projectId,
      role: "assistant",
      content: "",
      status: "processing",
      runModel,
    });
    expect((await t.run((ctx) => ctx.db.get(messageId)))?.runModel).toEqual(runModel);

    const lastUsedAt = () =>
      t.run(async (ctx) => (await ctx.db.get(keyId))?.lastUsedAt ?? null);
    expect(await lastUsedAt()).toBeNull();
    await t.mutation(api.system.markAiProviderKeyUsed, { internalKey: INTERNAL_KEY, keyId });
    expect(await lastUsedAt()).toEqual(expect.any(Number));

    await expect(
      t.mutation(api.system.markAiProviderKeyUsed, { internalKey: "wrong", keyId }),
    ).rejects.toThrow();
  });
});

describe("pictures per run", () => {
  const seedRun = (t: TestConvex, ownerId = ALICE) =>
    t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 0 });
      const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 0 });
      const messageId = await ctx.db.insert("messages", {
        projectId, conversationId, role: "assistant", content: "", status: "processing",
      });
      return { projectId, messageId };
    });
  const claimer = (t: TestConvex, ids: Awaited<ReturnType<typeof seedRun>>) => (claimId: string) =>
    t.mutation(api.aiProviders.claimImage, { internalKey: INTERNAL_KEY, ...ids, claimId });

  test("is off until the owner sets it, and off again with 0", async () => {
    const t = setup();
    const keyId = await createKey(t, ALICE);
    const { projectId } = await seedRun(t);
    const perRun = () => t.query(api.aiProviders.getImagesPerRun, { internalKey: INTERNAL_KEY, projectId });
    expect(await perRun()).toBe(0);

    await as(t, ALICE).mutation(api.aiProviders.setImagesPerRun, { keyId, imagesPerRun: 3 });
    expect(await perRun()).toBe(3);
    expect((await as(t, ALICE).query(api.aiProviders.list, {}))[0].imagesPerRun).toBe(3);

    await as(t, ALICE).mutation(api.aiProviders.setImagesPerRun, { keyId, imagesPerRun: 0 });
    expect(await perRun()).toBe(0);
  });

  test("refuses another user, a signed-out one, an unlisted number and a provider without pictures", async () => {
    const t = setup();
    const keyId = await createKey(t, ALICE);
    const anthropicId = await createKey(t, ALICE, { provider: "anthropic" });
    const set = (user: Pick<TestConvex, "mutation">, id: typeof keyId, imagesPerRun: number) =>
      user.mutation(api.aiProviders.setImagesPerRun, { keyId: id, imagesPerRun });

    await expect(set(as(t, BOB), keyId, 3)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(set(t, keyId, 3)).rejects.toThrow();
    await expect(set(as(t, ALICE), keyId, 1000)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    await expect(set(as(t, ALICE), anthropicId, 3)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect((await t.run((ctx) => ctx.db.get("aiProviderKeys", keyId)))?.imagesPerRun).toBeUndefined();
  });

  test("a run claims up to the limit, each claim once, also at the same moment", async () => {
    const t = setup();
    const keyId = await createKey(t, ALICE);
    await as(t, ALICE).mutation(api.aiProviders.setImagesPerRun, { keyId, imagesPerRun: 3 });
    const claim = claimer(t, await seedRun(t));

    expect(await claim("a")).toMatchObject({ refused: null, left: 2, key: { _id: keyId } });
    expect(await claim("a")).toEqual({ refused: "repeated" });
    const results = await Promise.all(["b", "c", "d"].map(claim));
    expect(results.filter(({ refused }) => refused === null)).toHaveLength(2);
    expect(results.filter(({ refused }) => refused === "limit")).toHaveLength(1);
    // The next run starts from zero.
    expect(await claimer(t, await seedRun(t))("e")).toMatchObject({ refused: null, left: 2 });
  });

  test("a claim never uses another user's key, a rejected one, or one switched off", async () => {
    const t = setup();
    const keyId = await createKey(t, ALICE);
    await as(t, ALICE).mutation(api.aiProviders.setImagesPerRun, { keyId, imagesPerRun: 3 });
    expect(await claimer(t, await seedRun(t, BOB))("a")).toEqual({ refused: "off" });

    await t.mutation(api.system.updateAiProviderKeyStatus, { internalKey: INTERNAL_KEY, keyId, userId: ALICE, status: "invalid" });
    expect(await claimer(t, await seedRun(t))("a")).toEqual({ refused: "off" });
  });

  test("a stopped run, another project and a wrong internal key can't claim", async () => {
    const t = setup();
    const keyId = await createKey(t, ALICE);
    await as(t, ALICE).mutation(api.aiProviders.setImagesPerRun, { keyId, imagesPerRun: 3 });
    const run = await seedRun(t);
    const other = await seedRun(t);

    await expect(claimer(t, { ...run, projectId: other.projectId })("a")).rejects.toMatchObject({ data: { code: "CONFLICT" } });
    await expect(t.mutation(api.aiProviders.claimImage, { ...run, internalKey: "wrong", claimId: "a" })).rejects.toThrow();
    await expect(t.query(api.aiProviders.getImagesPerRun, { projectId: run.projectId, internalKey: "wrong" })).rejects.toThrow();
    await t.run((ctx) => ctx.db.patch("messages", run.messageId, { status: "cancelled" }));
    await expect(claimer(t, run)("a")).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

describe("a ChatGPT account (ADR 0025)", () => {
  const account = {
    internalKey: INTERNAL_KEY, userId: ALICE, account: "someone@example.com", subject: "sub-1", clientId: "client-1",
    accessExpiresAt: 1, models: [{ id: "model-a", label: "Model A" }], ...SEALED,
  };
  const connected = async () => {
    const t = setup();
    expect(await t.mutation(api.aiProviders.saveChatGpt, account)).toBe("saved");
    const row = (await t.query(api.aiProviders.getChatGpt, { internalKey: INTERNAL_KEY, userId: ALICE }))!;
    return { t, keyId: row._id, row: () => t.run((ctx) => ctx.db.get("aiProviderKeys", row._id)) };
  };

  test("is kept once per user, and answers only the internal key", async () => {
    const { t, keyId } = await connected();
    expect(await t.mutation(api.aiProviders.saveChatGpt, { ...account, secretRef: "ref-2" })).toBe("saved");
    expect(await t.mutation(api.aiProviders.saveChatGpt, { ...account, subject: "sub-2" })).toBe("other_account");
    expect(await as(t, ALICE).query(api.aiProviders.list, {})).toHaveLength(1);
    expect(await as(t, BOB).query(api.aiProviders.list, {})).toEqual([]);
    expect(await t.query(api.aiProviders.getChatGpt, { internalKey: INTERNAL_KEY, userId: BOB })).toBeNull();

    const internalKey = "wrong";
    for (const call of [
      () => t.query(api.aiProviders.getChatGpt, { internalKey, userId: ALICE }),
      () => t.mutation(api.aiProviders.saveChatGpt, { ...account, internalKey }),
      () => t.mutation(api.aiProviders.setChatGptModels, { internalKey, keyId, models: [] }),
      () => t.mutation(api.aiProviders.claimChatGptRefresh, { internalKey, keyId, secretRef: "ref-2", leaseId: "l", leaseMs: 1 }),
      () => t.mutation(api.aiProviders.endChatGptRefresh, { internalKey, keyId, leaseId: "l", outcome: { kind: "failed" } }),
      () => t.mutation(api.aiProviders.deleteChatGpt, { internalKey, userId: ALICE }),
    ]) await expect(call()).rejects.toThrow("Invalid internal key");
  });

  test("can't be deleted as a key is, because its session has to be ended first", async () => {
    const { t, keyId, row } = await connected();
    await expect(as(t, ALICE).mutation(api.aiProviders.remove, { keyId })).rejects.toThrow("Disconnect ChatGPT");
    await expect(as(t, BOB).mutation(api.aiProviders.remove, { keyId })).rejects.toThrow();
    expect(await row()).not.toBeNull();
  });

  test("is refreshed by one caller at a time, and never with tokens that are out of date", async () => {
    const { t, keyId, row } = await connected();
    const claim = (leaseId: string, secretRef = "ref-1", leaseMs = 60_000) =>
      t.mutation(api.aiProviders.claimChatGptRefresh, { internalKey: INTERNAL_KEY, keyId, secretRef, leaseId, leaseMs });
    const refreshed = (leaseId: string, secretRef: string) => t.mutation(api.aiProviders.endChatGptRefresh, {
      internalKey: INTERNAL_KEY, keyId, leaseId, outcome: { kind: "refreshed", accessExpiresAt: 2, ...SEALED, secretRef },
    });
    expect(await claim("one", "ref-1", 0)).toBe("acquired");
    // The first lease has run out, so its holder is late.
    expect(await claim("two")).toBe("acquired");
    expect(await claim("three")).toBe("busy");
    expect(await refreshed("one", "stale")).toBe(false);
    expect(await refreshed("two", "ref-2")).toBe(true);
    expect(await claim("three")).toBe("changed");
    expect(await row()).toMatchObject({ secretRef: "ref-2", status: "active", chatgpt: { subject: "sub-1", accessExpiresAt: 2 } });

    // Signing in again meanwhile wins over a refresh that is still under way.
    expect(await claim("four", "ref-2")).toBe("acquired");
    await t.mutation(api.aiProviders.saveChatGpt, { ...account, secretRef: "ref-3" });
    expect(await refreshed("four", "ref-old")).toBe(false);
    expect(await row()).toMatchObject({ secretRef: "ref-3" });
  });
});
