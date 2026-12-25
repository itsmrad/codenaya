// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const convexClient = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex: convexClient }));

import { ModelRelayMiddleware, createRelayTurns } from "../src/features/ai-providers/server/model-relay";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const NOW = Date.UTC(2026, 9, 29, 10);

const setup = () => convexTest(schema, modules);
type T = ReturnType<typeof setup>;

const seedReply = (t: T, fields: Partial<Doc<"messages">> = {}) =>
  t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    return await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing",
      runModel: { modelId: "big", label: "Big" }, ...fields,
    });
  });

/** 10,000 input tokens for $0.10 (15 credits), output at $50 per million. */
const NOTHING = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
const CALL = {
  source: "platform" as "platform" | "promo", inputTokens: 10_000, cacheReadTokens: 2_000, inputUsd: 0.1, outputUsdPerMTok: 50, before: NOTHING,
};
/** The run's totals as `record` sends them for `costUsd`. */
const totals = (costUsd: number) => ({ ...NOTHING, inputTokens: costUsd * 100_000, outputTokens: 100, costUsd });
const start = (t: T, messageId: Id<"messages">, call: object | null = CALL, agentTaskId?: Id<"agentTasks">) =>
  t.mutation(api.credits.startModelCall, { internalKey: INTERNAL_KEY, messageId, agentTaskId, call: (call ?? undefined) as typeof CALL | undefined });
const record = (t: T, messageId: Id<"messages">, costUsd: number, fields: { endsCall?: boolean } = { endsCall: true }) =>
  t.mutation(api.credits.recordRunUsage, {
    internalKey: INTERNAL_KEY, messageId, source: "platform", inputTokens: costUsd * 100_000, outputTokens: 100, costUsd, ...fields,
  });
const stop = (t: T, messageId: Id<"messages">) =>
  t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" });
const write = (t: T, messageId: Id<"messages">, fields: { turn: number; attempt: number; start: number; text: string }) =>
  t.mutation(internal.liveText.write, { messageId, ...fields });
const ledger = (t: T) => t.run((ctx) => ctx.db.query("creditLedger").collect());
const openCalls = (t: T) => t.run((ctx) => ctx.db.query("openModelCalls").collect());
const used = async (t: T) =>
  (await t.query(api.credits.getForServer, { internalKey: INTERNAL_KEY, userId: ALICE }))?.periodUsed ?? 0;

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a model call that is running at a Stop", () => {
  test("is charged for its input, once, on top of the calls before it", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await start(t, messageId);
    await record(t, messageId, 0.2); // 30 credits
    await start(t, messageId, { ...CALL, before: totals(0.2) });
    await stop(t, messageId);
    await stop(t, messageId);

    expect(await used(t)).toBe(45);
    const [row, ...others] = await ledger(t);
    expect(others).toEqual([]);
    expect(row).toMatchObject({ credits: 45, inputTokens: 30_000, outputTokens: 100, cacheReadTokens: 2_000, model: "Big" });
    expect(row.costUsd).toBeCloseTo(0.3, 10);
    expect(await openCalls(t)).toEqual([]);
  });

  test("is charged for the text written so far, counting what was cut from the front", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await start(t, messageId);
    vi.setSystemTime(NOW + 1_000);
    await write(t, messageId, { turn: 1, attempt: 0, start: 7_000, text: "x".repeat(1_000) });
    await stop(t, messageId);

    // 2,000 tokens at $50 per million: $0.10.
    expect(await ledger(t)).toMatchObject([{ outputTokens: 2_000, credits: 30 }]);
  });

  test("is not charged for text of an earlier turn or attempt", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await write(t, messageId, { turn: 1, attempt: 0, start: 0, text: "x".repeat(8_000) });
    vi.setSystemTime(NOW + 1_000);
    await start(t, messageId);
    await stop(t, messageId);

    expect(await ledger(t)).toMatchObject([{ outputTokens: 0, credits: 15 }]);
  });

  test.each([
    { name: "the relay waits for the provider's headers", refusedEarly: false },
    { name: "the provider refused the try early", refusedEarly: true },
  ])("is not charged for the text of a try before it whose relay still writes, while $name", async ({ refusedEarly }) => {
    const t = setup();
    convexClient.query.mockImplementation((ref, args) => t.query(ref, args));
    convexClient.mutation.mockImplementation((ref, args) => t.mutation(ref, args));
    const messageId = await seedReply(t);
    await start(t, messageId);
    await write(t, messageId, { turn: 0, attempt: 0, start: 0, text: "x".repeat(8_000) });

    // Inngest lost the first try's caller and makes the second, as the run does: the gate, then the way.
    vi.setSystemTime(NOW + 1_000);
    await start(t, messageId);
    const relay = createRelayTurns({
      relayUrl: "https://a.convex.site/model-relay", internalKey: INTERNAL_KEY, messageId, provider: "openai", attempt: 1,
    });
    const adapter = { url: "https://api.openai.com/v1/chat/completions", headers: {}, format: "openai-chat" };
    await relay.run(async () => {
      (relay.model({} as never).onCall as unknown as (adapter: unknown, body: unknown) => void)(adapter, { messages: [] });
      await new ModelRelayMiddleware({ client: {} as never })
        .transformStepInput({ stepInfo: { stepType: "ai.infer", memoized: false } } as never);
    });
    expect(String(adapter.url)).toBe("https://a.convex.site/model-relay");
    const second = await t.mutation(internal.modelRelay.open, { messageId, turn: 0, attempt: 1 });
    if (!("slotId" in second)) throw new Error(second.refusal);
    if (refusedEarly) await t.mutation(internal.modelRelay.release, second);

    vi.setSystemTime(NOW + 2_000);
    expect(await write(t, messageId, { turn: 0, attempt: 0, start: 0, text: "x".repeat(10_000) })).toBe("stop");
    await stop(t, messageId);
    expect(await ledger(t)).toMatchObject([{ outputTokens: 0, credits: 15 }]);
  });

  test("costs what it really used when its usage still arrives", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await start(t, messageId);
    await stop(t, messageId);
    await record(t, messageId, 0.4);

    expect(await used(t)).toBe(60);
    expect(await ledger(t)).toMatchObject([{ credits: 60, costUsd: 0.4 }]);
  });

  test("is not charged again when the ledger already holds it", async () => {
    // A record that doesn't say it ends the call.
    const t = setup();
    const messageId = await seedReply(t);
    await start(t, messageId);
    await record(t, messageId, 0.4, { endsCall: false });
    await stop(t, messageId);
    expect(await used(t)).toBe(60);

    // A slow request can store the call after its record removed it.
    const next = await seedReply(t);
    await record(t, next, 0.4);
    await start(t, next);
    await stop(t, next);
    expect(await used(t)).toBe(120);
  });

  test("includes the calls before it whose record failed", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await start(t, messageId, { ...CALL, before: totals(0.2) });
    await stop(t, messageId);
    expect(await used(t)).toBe(45);
  });

  test("is charged when its project is deleted, and only its owner can do that", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    const id = (await t.run((ctx) => ctx.db.get("messages", messageId)))!.projectId;
    await start(t, messageId);

    await expect(t.withIdentity({ subject: "user_bob" }).mutation(api.projects.remove, { id })).rejects.toThrow();
    expect(await used(t)).toBe(0);
    expect(await openCalls(t)).toHaveLength(1);

    await t.withIdentity({ subject: ALICE }).mutation(api.projects.remove, { id });
    expect(await used(t)).toBe(15);
    expect(await openCalls(t)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get("messages", messageId)))?.status).toBe("cancelled");
  });

  test("is charged to the owner of a bot whose run is stopped", async () => {
    vi.stubEnv("BOTS_ENABLED", "true");
    const t = setup();
    const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 }));
    const botId = await t.withIdentity({ subject: ALICE }).mutation(api.bots.create, {
      projectId, name: "Tidy", instructions: "Tidy up", model: { modelId: "auto" }, toolNames: ["readFiles"],
      skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 1_000, enabled: true,
    });
    const owned = { internalKey: INTERNAL_KEY, ownerId: ALICE };
    const run = await t.mutation(api.botRuns.admitBotRun, { ...owned, botId, dedupeKey: "k" });
    if (!run.admitted) throw new Error(run.reason);
    const { messageId } = (await t.mutation(api.botRuns.openRun, {
      internalKey: INTERNAL_KEY, runId: run.runId, runModel: { modelId: "big", label: "Big" },
    }))!;
    await start(t, messageId);
    await t.mutation(api.botRuns.stopRun, { ...owned, runId: run.runId });

    expect(await used(t)).toBe(15);
    expect(await openCalls(t)).toEqual([]);
  });

  test("costs a promo run no credits, and is recorded as our cost", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await start(t, messageId, { ...CALL, source: "promo" });
    await stop(t, messageId);

    expect(await used(t)).toBe(0);
    expect(await ledger(t)).toMatchObject([{ source: "promo", credits: 0, costUsd: 0.1 }]);
  });

  test("is charged for each swarm worker still running, under its own model", async () => {
    const t = setup();
    const messageId = await seedReply(t, { mode: "swarm" });
    const task = (taskId: string) => t.run(async (ctx) => {
      const { projectId } = (await ctx.db.get("messages", messageId))!;
      return await ctx.db.insert("agentTasks", {
        projectId, messageId, taskId, role: "worker", title: "Task", brief: "", ownedPaths: [],
        modelId: "big", model: "Big", status: "running", steps: [], updatedAt: NOW,
      });
    });
    const running = await task("a");
    await start(t, messageId, { ...CALL, modelId: "small", model: "Small" }, running);
    const ended = await task("b");
    await start(t, messageId, CALL, ended);
    await t.run((ctx) => ctx.db.patch("agentTasks", ended, { status: "done" }));
    // Stopped by the user a moment before the whole run, so its last call is still running.
    const helper = await task("c");
    await start(t, messageId, CALL, helper);
    await t.withIdentity({ subject: ALICE }).mutation(api.agentTasks.stopTask, { agentTaskId: helper });
    await stop(t, messageId);

    expect(await ledger(t)).toMatchObject([
      { agentTaskId: running, model: "Small", costUsd: 0.1 }, { agentTaskId: helper, costUsd: 0.1 },
    ]);
    expect(await openCalls(t)).toEqual([]);
  });

  test("never keeps the run from stopping when the charge fails", async () => {
    const t = setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const messageId = await seedReply(t);
    await start(t, messageId);
    // Two rows for one account make its read throw.
    await t.run(async (ctx) => {
      for (let i = 0; i < 2; i++) {
        await ctx.db.insert("creditAccounts", { userId: ALICE, plan: "free", periodStartsAt: 0, periodUsed: 0, dayStartsAt: 0, dayUsed: 0 });
      }
    });
    await stop(t, messageId);

    expect((await t.run((ctx) => ctx.db.get("messages", messageId)))?.status).toBe("cancelled");
    expect(await ledger(t)).toEqual([]);
    expect(logged).toHaveBeenCalledOnce();
  });
});

describe("nothing is charged", () => {
  test("for a Stop between calls", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await start(t, messageId);
    await record(t, messageId, 0.2);
    await stop(t, messageId);
    expect(await used(t)).toBe(30);
  });

  test("for a run that failed or finished", async () => {
    const t = setup();
    for (const outcome of ["error", undefined] as const) {
      const messageId = await seedReply(t);
      await start(t, messageId);
      await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Reply", outcome });
    }
    expect(await used(t)).toBe(0);
    expect(await openCalls(t)).toEqual([]);
  });

  test("for a call that starts after the reply ended: it is refused", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    expect(await start(t, messageId)).toEqual({ running: true });
    await stop(t, messageId);
    expect(await start(t, messageId)).toEqual({ running: false });
    expect(await openCalls(t)).toEqual([]);
  });

  test("for a title: a finished reply lets it go on, a stopped one refuses it", async () => {
    const t = setup();
    const startTitle = async (status: Doc<"messages">["status"]) =>
      t.mutation(api.credits.startModelCall, { internalKey: INTERNAL_KEY, messageId: await seedReply(t, { status }), part: "title" });
    expect(await startTitle("completed")).toEqual({ running: true });
    expect(await startTitle("cancelled")).toEqual({ running: false });
    expect(await openCalls(t)).toEqual([]);
  });
});

test("the title's usage leaves the coding call open, and its small share is absorbed", async () => {
  const t = setup();
  const messageId = await seedReply(t);
  await start(t, messageId);
  expect(await start(t, messageId, null)).toEqual({ running: true });
  await record(t, messageId, 0.02, {});
  await stop(t, messageId);
  expect(await used(t)).toBe(15);
});
