// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";
import { MAX_SWARM_AGENTS } from "./swarm";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const OCT_29 = Date.UTC(2026, 9, 29, 10);

const setup = () => convexTest(schema, modules);
type TestConvex = ReturnType<typeof setup>;

/** An assistant message on a project `ownerId` owns. */
const seedMessage = (t: TestConvex, ownerId = ALICE) =>
  t.run(async (ctx) => {
    const user = await ctx.db.query("users").withIndex("by_clerkUserId", q => q.eq("clerkUserId", ownerId)).unique();
    if (!user) await ctx.db.insert("users", { clerkUserId: ownerId, updatedAt: 1 });
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    return await ctx.db.insert("messages", {
      conversationId,
      projectId,
      role: "assistant",
      content: "",
      status: "processing",
      runModel: { modelId: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
    });
  });

const record = (
  t: TestConvex,
  messageId: Awaited<ReturnType<typeof seedMessage>>,
  totals: { inputTokens: number; outputTokens: number; costUsd: number; cacheReadTokens?: number; cacheWriteTokens?: number; fullPriceCacheTokens?: number },
  source: "platform" | "promo" | "byok" = "platform",
) => t.mutation(api.credits.recordRunUsage, { internalKey: INTERNAL_KEY, messageId, source, ...totals });

const account = (t: TestConvex, userId = ALICE) =>
  t.query(api.credits.getForServer, { internalKey: INTERNAL_KEY, userId });

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(OCT_29);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("credits.recordRunUsage", () => {
  test("charges a platform run's running total once, to the project owner", async () => {
    const t = setup();
    const messageId = await seedMessage(t);

    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04 }); // 6 credits
    await record(t, messageId, { inputTokens: 3000, outputTokens: 400, costUsd: 0.1 }); // 15 in all
    // A replayed or retried earlier step: smaller totals change nothing.
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04 });
    await record(t, messageId, { inputTokens: 3000, outputTokens: 400, costUsd: 0.1 });

    expect(await account(t)).toEqual({
      plan: "free",
      periodStartsAt: Date.UTC(2026, 9, 1),
      periodUsed: 15,
      dayStartsAt: Date.UTC(2026, 9, 29),
      dayUsed: 15,
    });
    const rows = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(rows).toMatchObject([
      { userId: ALICE, messageId, source: "platform", model: "GPT-5.6 Luna", inputTokens: 3000, credits: 15 },
    ]);
  });

  test("stores the run's cache read and write tokens, which only grow", async () => {
    const t = setup();
    const messageId = await seedMessage(t);

    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04, cacheWriteTokens: 900 });
    await record(t, messageId, { inputTokens: 2000, outputTokens: 200, costUsd: 0.05, cacheReadTokens: 900, cacheWriteTokens: 950 });
    // A replayed earlier step changes nothing.
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04, cacheWriteTokens: 900 });

    const rows = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(rows).toMatchObject([{ inputTokens: 2000, cacheReadTokens: 900, cacheWriteTokens: 950, credits: 8 }]);
  });

  test("stores the cached input of a model we charge in full, the title's included, without a lower charge", async () => {
    const t = setup();
    const messageId = await seedMessage(t);
    await record(t, messageId, { inputTokens: 2000, outputTokens: 100, costUsd: 0.04, fullPriceCacheTokens: 900 });
    await t.mutation(api.credits.recordRunUsage, {
      internalKey: INTERNAL_KEY, messageId, source: "platform", part: "title", inputTokens: 100, outputTokens: 1, costUsd: 0, fullPriceCacheTokens: 50,
    });
    // A replayed earlier step changes nothing.
    await record(t, messageId, { inputTokens: 1000, outputTokens: 50, costUsd: 0.02 });
    const rows = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(rows).toMatchObject([{ inputTokens: 2100, fullPriceCacheTokens: 950, credits: 6 }]);
  });

  test.each(["before", "between", "after"])("charges the title once, on top of the run's totals (it arrives %s them)", async (when) => {
    const t = setup();
    const messageId = await seedMessage(t);
    const title = { inputTokens: 100, outputTokens: 10, costUsd: 0.02 };
    const named = async (at: string) => {
      if (at !== when) return;
      // The second one is a retried step.
      for (let i = 0; i < 2; i++) {
        await t.mutation(api.credits.recordRunUsage, { internalKey: INTERNAL_KEY, messageId, source: "platform", part: "title", ...title });
      }
    };
    await named("before");
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04 });
    await named("between");
    await record(t, messageId, { inputTokens: 3000, outputTokens: 400, costUsd: 0.1 });
    // A Stop: the title's call can end after it.
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" });
    await named("after");
    // A replayed earlier step changes nothing.
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04 });

    const rows = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(rows).toMatchObject([{ inputTokens: 3100, outputTokens: 410, credits: 18, title }]);
    expect(rows[0].costUsd).toBeCloseTo(0.12, 10);
    expect((await account(t))?.periodUsed).toBe(18);
  });

  test("records BYOK and promo runs at 0 credits", async () => {
    const t = setup();
    await record(t, await seedMessage(t), { inputTokens: 500, outputTokens: 50, costUsd: 0 }, "byok");
    await record(t, await seedMessage(t), { inputTokens: 500, outputTokens: 50, costUsd: 0.2 }, "promo");

    expect(await account(t)).toBeNull();
    const rows = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(rows.map((row) => [row.source, row.credits])).toEqual([
      ["byok", 0],
      ["promo", 0],
    ]);
  });

  test("starts a new day and month from zero", async () => {
    const t = setup();
    await record(t, await seedMessage(t), { inputTokens: 1, outputTokens: 1, costUsd: 0.2 }); // 30

    vi.setSystemTime(Date.UTC(2026, 9, 30, 1));
    await record(t, await seedMessage(t), { inputTokens: 1, outputTokens: 1, costUsd: 0.02 }); // 3
    expect(await account(t)).toMatchObject({ periodUsed: 33, dayUsed: 3 });

    vi.setSystemTime(Date.UTC(2026, 10, 1, 1));
    await record(t, await seedMessage(t), { inputTokens: 1, outputTokens: 1, costUsd: 0.02 });
    expect(await account(t)).toMatchObject({ periodStartsAt: Date.UTC(2026, 10, 1), periodUsed: 3, dayUsed: 3 });
  });

  test.each([Date.UTC(2026, 9, 30), Date.UTC(2027, 0, 1)])(
    "charges only new cumulative usage after UTC boundary %i, including concurrent runs and replays",
    async (boundary) => {
      const t = setup();
      vi.setSystemTime(boundary - 1);
      const first = await seedMessage(t);
      const second = await seedMessage(t);
      const totals = (costUsd: number) => ({ inputTokens: 1000, outputTokens: 100, costUsd });
      await record(t, first, totals(0.4)); // 60 credits before midnight
      const stored = await account(t);
      expect(stored?.dayUsed).toBe(60);

      vi.setSystemTime(boundary);
      // An old durable step replay neither charges nor materializes a reset.
      await record(t, first, totals(0.4));
      expect(await account(t)).toEqual(stored);
      await Promise.all([record(t, first, totals(0.42)), record(t, second, totals(0.02))]);
      const sameMonth = boundary === Date.UTC(2026, 9, 30);
      expect(await account(t)).toMatchObject({
        dayStartsAt: boundary, dayUsed: 6,
        periodStartsAt: sameMonth ? Date.UTC(2026, 9, 1) : boundary,
        periodUsed: sameMonth ? 66 : 6,
      });
      await record(t, first, totals(0.4));
      await record(t, first, totals(0.42));
      await record(t, second, totals(0.02));
      expect(await account(t)).toMatchObject({ dayUsed: 6, periodUsed: sameMonth ? 66 : 6 });
    },
  );

  test("rejects totals that aren't finite or are negative, and never lowers one", async () => {
    const t = setup();
    const messageId = await seedMessage(t);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      await expect(record(t, messageId, { inputTokens: 1, outputTokens: 1, costUsd: bad })).rejects.toThrow();
    }
    expect(await account(t)).toBeNull();

    await record(t, messageId, { inputTokens: 100, outputTokens: 10, costUsd: 0.1 });
    // Out of order: more input, less output than stored.
    await record(t, messageId, { inputTokens: 200, outputTokens: 5, costUsd: 0.1 });
    const [row] = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(row).toMatchObject({ inputTokens: 200, outputTokens: 10, costUsd: 0.1, credits: 15 });
    expect(await account(t)).toMatchObject({ periodUsed: 15 });
  });

  test("refuses a wrong internal key", async () => {
    const t = setup();
    const messageId = await seedMessage(t);
    await expect(
      t.mutation(api.credits.recordRunUsage, {
        internalKey: "wrong",
        messageId,
        source: "platform",
        inputTokens: 1,
        outputTokens: 1,
        costUsd: 1,
      }),
    ).rejects.toThrow();
    await expect(t.query(api.credits.getForServer, { internalKey: "wrong", userId: ALICE })).rejects.toThrow();
    expect(await account(t)).toBeNull();
  });
});

describe("credits.getMine", () => {
  test("returns only the caller's own account, and needs sign-in", async () => {
    const t = setup();
    await record(t, await seedMessage(t, ALICE), { inputTokens: 1, outputTokens: 1, costUsd: 0.1 });

    expect(await t.withIdentity({ subject: ALICE }).query(api.credits.getMine, {})).toMatchObject({
      periodUsed: 15,
    });
    expect(await t.withIdentity({ subject: BOB }).query(api.credits.getMine, {})).toBeNull();
    await expect(t.query(api.credits.getMine, {})).rejects.toThrow();
  });
});

describe("credits.getRunCredits", () => {
  test("sums the run's rows for its owner only", async () => {
    const t = setup();
    const messageId = await seedMessage(t);
    const getRunCredits = (subject: string) =>
      t.withIdentity({ subject }).query(api.credits.getRunCredits, { messageId });

    expect(await getRunCredits(ALICE)).toBeNull();
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04 }); // 6 credits
    const agentTaskId = await t.run(async (ctx) =>
      ctx.db.insert("agentTasks", {
        messageId,
        projectId: (await ctx.db.get("messages", messageId))!.projectId,
        taskId: "t1",
        role: "worker",
        title: "Worker",
        brief: "Do it",
        ownedPaths: [],
        modelId: "gpt-5.6-luna",
        model: "GPT-5.6 Luna",
        status: "running",
        steps: [],
        updatedAt: 1,
      }),
    );
    await t.mutation(api.credits.recordRunUsage, {
      internalKey: INTERNAL_KEY, messageId, agentTaskId, source: "platform",
      inputTokens: 10, outputTokens: 10, costUsd: 0.02, // 3 credits
    });

    expect(await getRunCredits(ALICE)).toBe(9);
    expect(await t.query(api.credits.runCreditsForServer, { internalKey: INTERNAL_KEY, messageId })).toBe(9);
    await expect(t.query(api.credits.runCreditsForServer, { internalKey: "wrong", messageId })).rejects.toThrow();
    expect(await getRunCredits(BOB)).toBeNull();
    await expect(t.query(api.credits.getRunCredits, { messageId })).rejects.toThrow();
  });

  test("counts every agent of a full swarm, sub-orchestrators' workers included", async () => {
    const t = setup();
    const messageId = await seedMessage(t);
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.04 }); // 6 credits
    for (let i = 0; i < MAX_SWARM_AGENTS; i++) {
      const agentTaskId = await t.run(async (ctx) =>
        ctx.db.insert("agentTasks", {
          messageId,
          projectId: (await ctx.db.get("messages", messageId))!.projectId,
          taskId: `t${i}`,
          role: "worker",
          title: "Worker",
          brief: "Do it",
          ownedPaths: [],
          modelId: "gpt-5.6-luna",
          model: "GPT-5.6 Luna",
          status: "running",
          steps: [],
          updatedAt: 1,
        }),
      );
      await t.mutation(api.credits.recordRunUsage, {
        internalKey: INTERNAL_KEY, messageId, agentTaskId, source: "platform",
        inputTokens: 10, outputTokens: 10, costUsd: 0.02, // 3 credits
      });
    }

    const credits = await t.withIdentity({ subject: ALICE }).query(api.credits.getRunCredits, { messageId });
    expect(credits).toBe(6 + 3 * MAX_SWARM_AGENTS);
  });
});

describe("model spend limits (ADR 0012)", () => {
  const LIMITED = "gpt-5.6-luna"; // the seeded messages' runModel
  const catalogModel = (id: string, spendLimit?: { perUserUsd?: number; totalUsd?: number; resets: "monthly" }) => ({
    id,
    name: id,
    vendor: "x",
    provider: "openrouter" as const,
    providerModelId: id,
    vision: false,
    tools: "reported" as const,
    pricing: { mode: "blended" as const, usdPerMTok: 1 },
    access: "everyone" as const,
    hidden: false,
    ...(spendLimit ? { spendLimit } : {}),
  });
  const seedCatalog = (t: TestConvex, limited = true) =>
    t.run((ctx) =>
      ctx.db.insert("platformCatalog", {
        models: [catalogModel(LIMITED, limited ? { perUserUsd: 1, resets: "monthly" } : undefined)],
        defaultModelId: LIMITED,
        utilityModelId: LIMITED,
        updatedAt: 1,
        updatedBy: "admin",
      }),
    );
  const spend = (t: TestConvex, userId = ALICE) =>
    t.query(api.modelSpend.getForServer, { internalKey: INTERNAL_KEY, userId, modelId: LIMITED });

  test("adds each run's growth to the user's and the site's spend, promo included", async () => {
    const t = setup();
    await seedCatalog(t);
    const first = await seedMessage(t, ALICE);
    await record(t, first, { inputTokens: 1, outputTokens: 1, costUsd: 0.1 });
    await record(t, first, { inputTokens: 2, outputTokens: 2, costUsd: 0.3 });
    await record(t, first, { inputTokens: 2, outputTokens: 2, costUsd: 0.3 }); // replayed: nothing new
    await record(t, await seedMessage(t, BOB), { inputTokens: 1, outputTokens: 1, costUsd: 0.2 }, "promo");
    await record(t, await seedMessage(t, BOB), { inputTokens: 1, outputTokens: 1, costUsd: 5 }, "byok");

    const month = Date.UTC(2026, 9, 1);
    expect(await spend(t, ALICE)).toEqual({
      user: { periodStartsAt: month, spentUsd: 0.3 },
      total: { periodStartsAt: month, spentUsd: expect.closeTo(0.5, 10) },
    });
    expect((await spend(t, BOB)).user).toEqual({ periodStartsAt: month, spentUsd: 0.2 });
  });

  test("charges a worker's usage to the model it actually ran when that is passed", async () => {
    const t = setup();
    await t.run((ctx) => ctx.db.insert("platformCatalog", {
      models: [LIMITED, "fallback-test"].map((id) => catalogModel(id, { perUserUsd: 1, resets: "monthly" })),
      defaultModelId: LIMITED, utilityModelId: LIMITED, updatedAt: 1, updatedBy: "admin",
    }));
    const messageId = await seedMessage(t);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { mode: "swarm" }));
    const projectId = await t.run(async (ctx) => (await ctx.db.get("messages", messageId))!.projectId);
    const [taskId] = await t.mutation(api.agentTasks.createTasks, {
      internalKey: INTERNAL_KEY, messageId, projectId,
      tasks: [{ taskId: "a", role: "worker" as const, title: "A", brief: "A", ownedPaths: [], modelId: LIMITED, model: "Planned" }],
    });
    await t.mutation(api.credits.recordRunUsage, {
      internalKey: INTERNAL_KEY, messageId, agentTaskId: taskId, modelId: "fallback-test", model: "Fallback",
      source: "platform", inputTokens: 1, outputTokens: 1, costUsd: 0.2,
    });
    const rows = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(rows).toMatchObject([{ agentTaskId: taskId, model: "Fallback" }]);
    const spends = await t.run((ctx) => ctx.db.query("modelSpend").collect());
    expect(spends.map((row) => row.modelId)).toEqual(["fallback-test", "fallback-test"]);
  });

  test("meters each worker independently using its own model, preserving the parent row and replay safety", async () => {
    const t = setup();
    const workerModels = ["haiku-test", "sonnet-test"];
    await t.run((ctx) => ctx.db.insert("platformCatalog", {
      models: [LIMITED, ...workerModels].map((id) => catalogModel(id, { perUserUsd: 1, resets: "monthly" })),
      defaultModelId: LIMITED, utilityModelId: LIMITED, updatedAt: 1, updatedBy: "admin",
    }));
    const messageId = await seedMessage(t);
    // This existing parent row has no agentTaskId, just like pre-swarm ledger rows.
    await record(t, messageId, { inputTokens: 100, outputTokens: 10, costUsd: 0.04 });
    await t.run((ctx) => ctx.db.patch("messages", messageId, { mode: "swarm" }));
    const projectId = await t.run(async (ctx) => (await ctx.db.get("messages", messageId))!.projectId);
    const ids = await t.mutation(api.agentTasks.createTasks, {
      internalKey: INTERNAL_KEY, messageId, projectId,
      tasks: workerModels.map((modelId, i) => ({
        taskId: `task-${i}`, role: "worker" as const, title: "Build", brief: "Build", ownedPaths: [],
        modelId, model: `Worker ${i}`,
      })),
    });
    const workerRecord = (i: number, costUsd: number) => t.mutation(api.credits.recordRunUsage, {
      internalKey: INTERNAL_KEY, messageId, agentTaskId: ids[i], source: "platform",
      inputTokens: costUsd * 1000, outputTokens: costUsd * 100, costUsd,
    });
    await workerRecord(0, 0.1);
    await workerRecord(1, 0.3);
    await workerRecord(0, 0.2);
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.1 });
    const rows = await t.run((ctx) => ctx.db.query("creditLedger").collect());
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.agentTaskId === undefined)).toMatchObject({ model: "GPT-5.6 Luna", credits: 6, costUsd: 0.1 });
    expect(rows.find((row) => row.agentTaskId === ids[0])).toMatchObject({ model: "Worker 0", credits: 14, costUsd: 0.2 });
    expect(rows.find((row) => row.agentTaskId === ids[1])).toMatchObject({ model: "Worker 1", credits: 0, costUsd: 0.3 });
    expect(await account(t)).toMatchObject({ periodUsed: 20, dayUsed: 20 });
    const spends = await t.run((ctx) => ctx.db.query("modelSpend").collect());
    for (const [modelId, spentUsd] of [[LIMITED, 0.1], [workerModels[0], 0.2], [workerModels[1], 0.3]] as const) {
      expect(spends.filter((row) => row.modelId === modelId)).toMatchObject([
        { userId: ALICE, spentUsd: expect.closeTo(spentUsd, 10) },
        { userId: null, spentUsd: expect.closeTo(spentUsd, 10) },
      ]);
    }
    vi.setSystemTime(OCT_29 + 1000);
    await workerRecord(0, 0.2);
    await workerRecord(0, 0.1);
    await workerRecord(1, 0.3);
    await record(t, messageId, { inputTokens: 1000, outputTokens: 100, costUsd: 0.1 });
    expect(await t.run((ctx) => ctx.db.query("creditLedger").collect())).toEqual(rows);
    expect(await t.run((ctx) => ctx.db.query("modelSpend").collect())).toEqual(spends);
    expect(await account(t)).toMatchObject({ periodUsed: 20, dayUsed: 20 });

    const otherMessage = await seedMessage(t, BOB);
    await expect(t.mutation(api.credits.recordRunUsage, {
      internalKey: INTERNAL_KEY, messageId: otherMessage, agentTaskId: ids[0], source: "platform",
      inputTokens: 1, outputTokens: 1, costUsd: 1,
    })).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await account(t, BOB)).toBeNull();
    await t.run((ctx) => ctx.db.delete("agentTasks", ids[0]));
    await expect(workerRecord(0, 0.5)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await account(t)).toMatchObject({ periodUsed: 20 });
  });

  test("starts a new period from zero", async () => {
    const t = setup();
    await seedCatalog(t);
    await record(t, await seedMessage(t), { inputTokens: 1, outputTokens: 1, costUsd: 0.9 });
    vi.setSystemTime(Date.UTC(2026, 10, 2));
    await record(t, await seedMessage(t), { inputTokens: 1, outputTokens: 1, costUsd: 0.1 });
    expect((await spend(t)).user).toEqual({ periodStartsAt: Date.UTC(2026, 10, 1), spentUsd: 0.1 });
  });

  test("lists the site's spend for the catalog's limited models only, to admins", async () => {
    const t = setup();
    await seedCatalog(t);
    // Removed models' rows stay; they sort before the active model in the index.
    await t.run(async (ctx) => {
      for (let i = 0; i < 300; i++) {
        await ctx.db.insert("modelSpend", { userId: null, modelId: `a-removed-${i}`, periodStartsAt: 0, spentUsd: 1 });
      }
    });
    await record(t, await seedMessage(t), { inputTokens: 1, outputTokens: 1, costUsd: 0.4 });

    const admin = { subject: "user_admin", email: "admin@example.com", emailVerified: true };
    vi.stubEnv("ADMIN_EMAIL", admin.email);
    expect(await t.withIdentity(admin).query(api.modelSpend.listTotalsForAdmin, {})).toEqual([
      { modelId: LIMITED, periodStartsAt: Date.UTC(2026, 9, 1), spentUsd: 0.4 },
    ]);
    await expect(t.withIdentity({ subject: ALICE }).query(api.modelSpend.listTotalsForAdmin, {})).rejects.toThrow();
  });

  test("counts nothing for a model without a limit", async () => {
    const t = setup();
    await seedCatalog(t, false);
    await record(t, await seedMessage(t), { inputTokens: 1, outputTokens: 1, costUsd: 0.5 });
    expect(await spend(t)).toEqual({ user: null, total: null });
  });
});

describe("credits.recordTranscriptionUsage", () => {
  const transcribe = (t: TestConvex, costUsd: number, internalKey = INTERNAL_KEY) =>
    t.mutation(api.credits.recordTranscriptionUsage, { internalKey, userId: ALICE, costUsd });

  test("charges the user, rounding a fraction of a cent up to a credit", async () => {
    const t = setup();

    await t.run(ctx => ctx.db.insert("users", { clerkUserId: ALICE, updatedAt: 1 }));
    await transcribe(t, 0.0002); // 10 seconds of audio
    await transcribe(t, 0.0002);

    expect(await account(t)).toMatchObject({ periodUsed: 2, dayUsed: 2 });
    expect(await account(t, BOB)).toBeNull();
  });

  test("refuses a bad key or a negative cost", async () => {
    const t = setup();

    await expect(transcribe(t, 0.01, "wrong")).rejects.toThrow();
    await expect(transcribe(t, -1)).rejects.toThrow(/not negative/);
    expect(await account(t)).toBeNull();
  });
});
