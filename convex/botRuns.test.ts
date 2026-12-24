// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  DEDUPE_KEY_MAX_LENGTH,
  FAILURES_TO_DISABLE,
  MAX_PARALLEL_RUNS_PER_OWNER,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_RUNS_PER_CHAIN,
  RUN_ERROR_MAX_LENGTH,
  RUN_START_TIMEOUT_MS,
} from "../src/features/bots/limits";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { CASCADE_BATCH_SIZE } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const NOON = Date.UTC(2026, 11, 23, 12);
const DAY_MS = 24 * 60 * 60 * 1000;

const setup = () => {
  const t = convexTest(schema, modules);
  return { t, alice: t.withIdentity({ subject: ALICE }), bob: t.withIdentity({ subject: BOB }) };
};
type T = ReturnType<typeof setup>["t"];

const code = (expected: string) => ({ data: { code: expected } });

const FIELDS = {
  name: "Tidy",
  instructions: "Tidy up the code",
  model: { modelId: "auto" },
  toolNames: ["readFiles", "editFile"],
  skillKeys: [] as string[],
  connectionIds: [] as Id<"projectConnections">[],
  creditsPerRun: 5,
  creditsPerDay: 1_000,
  enabled: true,
};

const addProject = (t: T, ownerId = ALICE) =>
  t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 }));

/** A bot in a project of its own. */
const addBot = async (t: T, ownerId = ALICE, fields: Partial<typeof FIELDS> = {}) => {
  const projectId = await addProject(t, ownerId);
  const botId = await t
    .withIdentity({ subject: ownerId })
    .mutation(api.bots.create, { projectId, ...FIELDS, ...fields });
  return { projectId, botId };
};

let nextKey = 0;
const admit = (
  t: T,
  botId: Id<"bots">,
  rest: { ownerId?: string; dedupeKey?: string; parentRunId?: Id<"botRuns">; trigger?: "manual" | "schedule" | "handoff" } = {},
) =>
  t.mutation(api.botRuns.admitBotRun, {
    internalKey: INTERNAL_KEY,
    botId,
    ownerId: ALICE,
    dedupeKey: `key-${nextKey++}`,
    ...rest,
  });

/** Admits a run that must be allowed. */
const start = async (t: T, botId: Id<"bots">, rest: Parameters<typeof admit>[2] = {}) => {
  const result = await admit(t, botId, rest);
  if (!result.admitted) throw new Error(`refused: ${result.reason}`);
  return result.runId;
};

/** The run asks to hand work to `botId`, as its owner allows. */
const offer = (t: T, runId: Id<"botRuns">, botId: Id<"bots">) =>
  t.run(async (ctx) => {
    const run = (await ctx.db.get("botRuns", runId))!;
    await ctx.db.patch("bots", run.botId, { handoffBotIds: [botId] });
    await ctx.db.patch("botRuns", runId, { handoff: { botId, botName: "Next", brief: "Go on", status: "waiting" } });
  });
/** Starts the run that `parentRunId`, which is over, handed work to. */
const startNext = async (t: T, botId: Id<"bots">, parentRunId: Id<"botRuns">) => {
  await offer(t, parentRunId, botId);
  return await start(t, botId, { parentRunId });
};

type End = { status: "completed" } | { status: "failed"; error: string } | { status: "stopped"; stoppedBy: "owner" | "user_message" | "limit" };
const end = (t: T, runId: Id<"botRuns">, how: End = { status: "completed" }) =>
  t.mutation(api.botRuns.endRun, { internalKey: INTERNAL_KEY, runId, end: how });
const fail = (t: T, runId: Id<"botRuns">) => end(t, runId, { status: "failed", error: "boom" });

const owned = { internalKey: INTERNAL_KEY, ownerId: ALICE };
const ids = (stopped: { runId: Id<"botRuns"> }[]) => stopped.map(({ runId }) => runId);
const stopRun = async (t: T, runId: Id<"botRuns">) => ids(await t.mutation(api.botRuns.stopRun, { ...owned, runId }));
const stopChain = async (t: T, runId: Id<"botRuns">) => ids(await t.mutation(api.botRuns.stopChain, { ...owned, runId }));
const stopAll = async (t: T) => ids(await t.mutation(api.botRuns.stopAll, owned));
const removeBot = (t: T, botId: Id<"bots">) => t.mutation(api.bots.remove, { ...owned, botId });

const RUN_MODEL = { modelId: "m", label: "M" };
const open = (t: T, runId: Id<"botRuns">) =>
  t.mutation(api.botRuns.openRun, { internalKey: INTERNAL_KEY, runId, runModel: RUN_MODEL });
/** Admits a run and gives it its messages, as a start does. */
const begin = async (t: T, botId: Id<"bots">) => {
  const runId = await start(t, botId);
  return { runId, ...(await open(t, runId))! };
};
const admitCall = (t: T, messageId: Id<"messages">) =>
  t.mutation(api.botRuns.admitModelCall, { internalKey: INTERNAL_KEY, messageId });
const reply = (t: T, messageId: Id<"messages">, outcome?: "error", stoppedByLimit?: true) =>
  t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "x", outcome, stoppedByLimit });
/** A whole run: it starts, makes a model call and ends. */
const work = async (t: T, botId: Id<"bots">, outcome?: "error", stoppedByLimit?: true) => {
  const { runId, messageId } = await begin(t, botId);
  expect(await admitCall(t, messageId)).toBe(true);
  await reply(t, messageId, outcome, stoppedByLimit);
  return runId;
};
const failUnsent = (t: T, runId: Id<"botRuns">) =>
  t.mutation(api.botRuns.failUnsentRun, { internalKey: INTERNAL_KEY, runId, error: "not sent", reply: "Sorry" });
const getMessage = (t: T, id: Id<"messages">) => t.run((ctx) => ctx.db.get("messages", id));

const getRun = (t: T, runId: Id<"botRuns">) => t.run((ctx) => ctx.db.get("botRuns", runId)) as Promise<Doc<"botRuns">>;
const getBot = (t: T, botId: Id<"bots">) => t.run((ctx) => ctx.db.get("bots", botId)) as Promise<Doc<"bots">>;
const allRuns = (t: T) => t.run((ctx) => ctx.db.query("botRuns").collect());

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.stubEnv("BOTS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("access", () => {
  test("another user's, a missing and a malformed run or bot are all refused alike", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const runId = await start(t, botId);
    const bob = { internalKey: INTERNAL_KEY, ownerId: BOB };
    for (const stop of [api.botRuns.stopRun, api.botRuns.stopChain]) {
      await expect(t.mutation(stop, { ...bob, runId })).rejects.toMatchObject(code("NOT_FOUND"));
      await expect(t.mutation(stop, { ...owned, runId: "nope" })).rejects.toMatchObject(code("NOT_FOUND"));
    }
    expect(await t.mutation(api.botRuns.stopAll, bob)).toEqual([]);
    await expect(t.mutation(api.bots.remove, { ...bob, botId })).rejects.toMatchObject(code("NOT_FOUND"));
    await expect(admit(t, botId, { ownerId: BOB })).rejects.toMatchObject(code("NOT_FOUND"));
    for (const id of [botId, "nope"]) {
      await expect(t.query(api.botRuns.modelForStart, { ...bob, botId: id, dedupeKey: "k" })).rejects.toMatchObject(code("NOT_FOUND"));
    }
    // Bob can't hang his bot's run off Alice's either.
    const his = await addBot(t, BOB);
    await expect(admit(t, his.botId, { ownerId: BOB, parentRunId: runId })).rejects.toMatchObject(code("NOT_FOUND"));
    expect(await getRun(t, runId)).toMatchObject({ status: "running" });
  });

  test("the server functions need the internal key", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    const { runId, messageId } = await begin(t, botId);
    const wrong = { internalKey: "wrong", ownerId: ALICE };
    const { internalKey } = wrong;
    for (const call of [
      () => t.mutation(api.botRuns.admitBotRun, { ...wrong, botId, dedupeKey: "k" }),
      () => t.mutation(api.botRuns.openRun, { internalKey, runId, runModel: RUN_MODEL }),
      () => t.mutation(api.botRuns.endRun, { internalKey, runId, end: { status: "completed" } }),
      () => t.mutation(api.botRuns.stopForUserMessage, { internalKey, projectId }),
      () => t.mutation(api.botRuns.stopRun, { ...wrong, runId }),
      () => t.mutation(api.botRuns.stopChain, { ...wrong, runId }),
      () => t.mutation(api.botRuns.stopAll, wrong),
      () => t.mutation(api.bots.remove, { ...wrong, botId }),
      () => t.query(api.botRuns.modelForStart, { ...wrong, botId, dedupeKey: "k" }),
      () => t.mutation(api.botRuns.admitModelCall, { internalKey, messageId }),
      () => t.mutation(api.botRuns.failUnsentRun, { internalKey, runId, error: "x", reply: "x" }),
    ]) await expect(call()).rejects.toMatchObject(code("UNAUTHENTICATED"));
    expect(await getRun(t, runId)).toMatchObject({ status: "running" });
  });
});

describe("admitBotRun", () => {
  test("records an admitted run", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    expect(await getRun(t, await start(t, botId))).toMatchObject({
      botId, botName: "Tidy", projectId, ownerId: ALICE, depth: 0, status: "running", reservedCredits: 5,
    });
  });

  test("refuses unless BOTS_ENABLED is exactly true", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    for (const value of [undefined, "", "1", "TRUE", "false"]) {
      vi.stubEnv("BOTS_ENABLED", value);
      expect(await admit(t, botId)).toMatchObject({ admitted: false, reason: "bots_off", message: expect.any(String) });
    }
    expect(await allRuns(t)).toEqual([]);
  });

  test("refuses every start while the project is archived, including a manual one", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    await alice.mutation(api.projects.archive, { id: projectId });
    expect(await admit(t, botId, { trigger: "manual" })).toMatchObject({
      admitted: false,
      reason: "project_archived",
      message: "This project is archived. Restore it to run its bots.",
    });
    expect(await admit(t, botId, { trigger: "schedule" })).toMatchObject({ reason: "project_archived" });
    expect(await allRuns(t)).toEqual([]);
  });

  test("refuses a start while the project is being imported, and allows it after", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    await t.run((ctx) => ctx.db.patch("projects", projectId, { importStatus: "importing" }));
    expect(await admit(t, botId)).toMatchObject({ admitted: false, reason: "project_importing" });
    expect(await allRuns(t)).toEqual([]);
    await t.run((ctx) => ctx.db.patch("projects", projectId, { importStatus: "completed" }));
    expect(await admit(t, botId)).toMatchObject({ admitted: true });
  });

  test("refuses a switched-off bot, and one whose project is being deleted", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t, ALICE, { enabled: false });
    expect(await admit(t, botId)).toMatchObject({ reason: "bot_disabled" });
    await alice.mutation(api.bots.update, { botId, enabled: true });
    await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1 }));
    await expect(admit(t, botId)).rejects.toMatchObject(code("NOT_FOUND"));
  });

  test("a repeated key returns the first run, whatever has changed since", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const runId = await start(t, botId, { dedupeKey: "delivery-1" });
    const again = { admitted: true, runId, existing: true, reservedCredits: 5, model: FIELDS.model };
    expect(await admit(t, botId, { dedupeKey: "delivery-1" })).toEqual({ ...again, status: "running" });
    const opened = (await open(t, runId))!;
    expect(opened).toEqual({ projectId, conversationId: expect.any(String), messageId: expect.any(String), runModel: RUN_MODEL });
    expect(await admit(t, botId, { dedupeKey: "delivery-1" })).toEqual({ ...again, status: "running", opened });
    await reply(t, opened.messageId);
    await alice.mutation(api.bots.update, { botId, enabled: false });
    vi.stubEnv("BOTS_ENABLED", "false");
    expect(await admit(t, botId, { dedupeKey: "delivery-1" })).toEqual({ ...again, status: "completed", opened });
    expect(await allRuns(t)).toHaveLength(1);
  });

  test("a key belongs to one bot and has a bounded length", async () => {
    const { t } = setup();
    const [first, second] = [await addBot(t), await addBot(t)];
    const dedupeKey = "x".repeat(DEDUPE_KEY_MAX_LENGTH);
    expect(await start(t, first.botId, { dedupeKey })).not.toBe(await start(t, second.botId, { dedupeKey }));
    for (const bad of ["", `${dedupeKey}x`]) {
      await expect(admit(t, first.botId, { dedupeKey: bad })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
  });

  test("simultaneous starts: one per key, one per project, two per owner", async () => {
    const { t } = setup();
    const bots = [await addBot(t), await addBot(t), await addBot(t)];

    const sameKey = await Promise.all([1, 2, 3].map(() => admit(t, bots[0].botId, { dedupeKey: "same" })));
    expect(sameKey.filter((r) => r.admitted && !r.existing)).toHaveLength(1);
    expect(await allRuns(t)).toHaveLength(1);
    await end(t, (await allRuns(t))[0]._id);

    const sameProject = await Promise.all([admit(t, bots[0].botId), admit(t, bots[0].botId)]);
    expect(sameProject.map((r) => (r.admitted ? "ok" : r.reason)).sort()).toEqual(["ok", "project_busy"]);
    for (const run of await allRuns(t)) await end(t, run._id);

    const sameOwner = await Promise.all(bots.map(({ botId }) => admit(t, botId)));
    expect(sameOwner.filter((r) => r.admitted)).toHaveLength(MAX_PARALLEL_RUNS_PER_OWNER);
    expect(sameOwner.filter((r) => !r.admitted)).toMatchObject([{ reason: "owner_busy" }]);
  });

  test("an owner's parallel limit frees up when a run ends and ignores other owners", async () => {
    const { t } = setup();
    const his = await addBot(t, BOB);
    await start(t, his.botId, { ownerId: BOB });
    const runs: Id<"botRuns">[] = [];
    for (let i = 0; i < MAX_PARALLEL_RUNS_PER_OWNER; i++) runs.push(await start(t, (await addBot(t)).botId));
    const { botId } = await addBot(t);
    expect(await admit(t, botId)).toMatchObject({ reason: "owner_busy" });
    await end(t, runs[0]);
    await start(t, botId);
  });

  test("a project with a running message is busy; a finished one is not", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    const messageId = await t.run(async (ctx) =>
      ctx.db.insert("messages", {
        projectId, role: "assistant", content: "", status: "processing",
        conversationId: await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 }),
      }),
    );
    expect(await admit(t, botId)).toMatchObject({ reason: "project_busy" });
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
    await start(t, botId);
  });

  test("a bot runs MAX_RUNS_PER_BOT_PER_DAY times per UTC day", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    for (let i = 0; i < MAX_RUNS_PER_BOT_PER_DAY; i++) await work(t, botId);
    vi.setSystemTime(NOON + DAY_MS / 2 - 1);
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_runs" });
    vi.setSystemTime(NOON + DAY_MS / 2);
    await start(t, botId);
  });

  test("a run counts on the day it starts, once, however often its start is retried", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    vi.setSystemTime(NOON + DAY_MS / 2 - 1);
    const runId = await start(t, botId, { dedupeKey: "late" });
    vi.setSystemTime(NOON + DAY_MS / 2);
    const { messageId } = (await open(t, runId))!;
    for (let i = 0; i < 3; i++) {
      expect(await start(t, botId, { dedupeKey: "late" })).toBe(runId);
      expect((await open(t, runId))!.messageId).toBe(messageId);
      expect(await admitCall(t, messageId)).toBe(true);
    }
    await reply(t, messageId);
    for (let i = 1; i < MAX_RUNS_PER_BOT_PER_DAY; i++) await work(t, botId);
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_runs" });
  });

  test("runs that never started count toward neither the day nor the failures in a row", async () => {
    const { t } = setup();
    const { botId } = await addBot(t, ALICE, { creditsPerRun: 5, creditsPerDay: 10 });
    await work(t, botId, "error");
    for (let i = 0; i < MAX_RUNS_PER_BOT_PER_DAY; i++) {
      const { runId, messageId } = await begin(t, botId);
      if (i % 2) await failUnsent(t, runId);
      else await reply(t, messageId, "error"); // the engine refused it before any model call
    }
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: 1 });
    await work(t, botId);
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_credits" });
  });

  test("the day's reserved credits may reach the daily cap but not pass it", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t, ALICE, { creditsPerRun: 5, creditsPerDay: 10 });
    await work(t, botId);
    await alice.mutation(api.bots.update, { botId, creditsPerRun: 6 });
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_credits" });
    await alice.mutation(api.bots.update, { botId, creditsPerRun: 5 });
    await work(t, botId);
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_credits" });
  });

  test("the day counts the higher of a run's limit and what it was charged, usage that came late included", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t, ALICE, { creditsPerRun: 5, creditsPerDay: 14 });
    const { messageId } = await getRun(t, await work(t, botId));
    const charge = (costUsd: number) => t.mutation(api.credits.recordRunUsage, {
      internalKey: INTERNAL_KEY, messageId: messageId!, source: "platform", inputTokens: 1, outputTokens: 1, costUsd,
    });
    const admits = async () => {
      const result = await admit(t, botId);
      if (result.admitted) await end(t, result.runId);
      return result.admitted || result.reason;
    };
    await charge(0.02); // 3 credits: the run still counts as 5
    await work(t, botId);
    expect(await admits()).toBe("daily_credits");
    await alice.mutation(api.bots.update, { botId, creditsPerDay: 15 });
    expect(await admits()).toBe(true);
    await charge(0.04); // 6 credits, recorded after the run ended
    expect(await admits()).toBe("daily_credits");
  });

  test("a chain goes two hand-offs deep", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const runs = [await start(t, botId)];
    for (const depth of [1, 2]) {
      await end(t, runs[depth - 1]);
      runs.push(await startNext(t, botId, runs[depth - 1]));
      expect(await getRun(t, runs[depth])).toMatchObject({ depth, parentRunId: runs[depth - 1], rootRunId: runs[0] });
    }
    await end(t, runs[2]);
    await offer(t, runs[2], botId);
    expect(await admit(t, botId, { parentRunId: runs[2] })).toMatchObject({ reason: "depth_limit" });
  });

  test("a chain has at most MAX_RUNS_PER_CHAIN runs, and none after one was stopped", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const root = await start(t, botId);
    await end(t, root);
    for (let i = 1; i < MAX_RUNS_PER_CHAIN; i++) await end(t, await startNext(t, botId, root));
    await offer(t, root, botId);
    expect(await admit(t, botId, { parentRunId: root })).toMatchObject({ reason: "chain_limit" });

    const other = await start(t, botId);
    await stopRun(t, other);
    await offer(t, other, botId);
    expect(await admit(t, botId, { parentRunId: other })).toMatchObject({ reason: "chain_stopped" });
  });

  test("a chain stays in its project", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const neighbour = await alice.mutation(api.bots.create, { projectId, ...FIELDS });
    const elsewhere = await addBot(t);
    const parentRunId = await start(t, botId);
    await end(t, parentRunId);
    await offer(t, parentRunId, elsewhere.botId);
    expect(await admit(t, elsewhere.botId, { parentRunId })).toMatchObject({ admitted: false, reason: "other_project" });
    expect(await allRuns(t)).toHaveLength(1);
    await startNext(t, neighbour, parentRunId);
  });
});

describe("ending a run", () => {
  test.each<End>([
    { status: "completed" },
    { status: "failed", error: "boom" },
    { status: "stopped", stoppedBy: "user_message" },
    { status: "stopped", stoppedBy: "limit" },
  ])("$status is final", async (first) => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const runId = await start(t, botId);
    expect(await end(t, runId, first)).toBe(true);
    const ended = await getRun(t, runId);
    expect(ended).toMatchObject({ ...first, endedAt: NOON });

    vi.setSystemTime(NOON + 1);
    expect(await end(t, runId)).toBe(false);
    expect(await fail(t, runId)).toBe(false);
    for (const stop of [stopRun, stopChain]) expect(await stop(t, runId)).toEqual([]);
    expect(await stopAll(t)).toEqual([]);
    expect(await getRun(t, runId)).toEqual(ended);
  });

  test("a long error is cut", async () => {
    const { t } = setup();
    const runId = await start(t, (await addBot(t)).botId);
    await end(t, runId, { status: "failed", error: "x".repeat(RUN_ERROR_MAX_LENGTH + 1) });
    expect((await getRun(t, runId)).error).toHaveLength(RUN_ERROR_MAX_LENGTH);
  });

  test("three failures in a row switch the bot off; switching it on starts the count again", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t);
    for (let i = 1; i < FAILURES_TO_DISABLE; i++) await fail(t, await work(t, botId, "error"));
    // Reporting a failure twice counts once, a stop counts neither way, and a success resets.
    const stopped = await begin(t, botId);
    await admitCall(t, stopped.messageId);
    await stopRun(t, stopped.runId);
    await fail(t, stopped.runId);
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: FAILURES_TO_DISABLE - 1 });
    await work(t, botId);
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: 0 });

    for (let i = 0; i < FAILURES_TO_DISABLE; i++) await work(t, botId, "error");
    expect(await getBot(t, botId)).toMatchObject({ enabled: false, consecutiveFailures: FAILURES_TO_DISABLE });
    expect(await admit(t, botId)).toMatchObject({ reason: "bot_disabled" });

    await alice.mutation(api.bots.update, { botId, enabled: true });
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: 0 });
    await start(t, botId);
  });

  // "error" is a reply whose last build check failed.
  test.each([undefined, "error"] as const)("a run ended by a limit is stopped once and counts neither way (reply: %s)", async (outcome) => {
    const { t } = setup();
    const { botId } = await addBot(t);
    for (let i = 1; i < FAILURES_TO_DISABLE; i++) await work(t, botId, "error");

    const runId = await work(t, botId, outcome, true);
    const ended = await getRun(t, runId);
    expect(ended).toMatchObject({ status: "stopped", stoppedBy: "limit", endedAt: NOON });
    expect(ended).not.toHaveProperty("error");
    expect(await getMessage(t, ended.messageId!)).toMatchObject({ status: "completed", content: "x" });
    // A replay, and a late failure of the same run.
    vi.setSystemTime(NOON + 1);
    await reply(t, ended.messageId!, outcome, true);
    await reply(t, ended.messageId!, "error");
    expect(await getRun(t, runId)).toEqual(ended);
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: FAILURES_TO_DISABLE - 1 });
    expect(await admit(t, botId, { parentRunId: runId })).toMatchObject({ reason: "chain_stopped" });

    await work(t, botId, "error");
    expect(await getBot(t, botId)).toMatchObject({ enabled: false, consecutiveFailures: FAILURES_TO_DISABLE });
  });

  test("a run at its step limit completed, and its ending counts for nothing", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    await work(t, botId, "error");
    const { runId, messageId } = await begin(t, botId);
    await admitCall(t, messageId);
    await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "x", ending: "step_limit" });
    const ended = await getRun(t, runId);
    expect(ended.status).toBe("completed");
    expect(ended).not.toHaveProperty("stoppedBy");
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: 0 });
    expect(await getMessage(t, messageId)).toMatchObject({ ending: "step_limit" });
  });

  test("a stop that came before the limit's ending stands", async () => {
    const { t } = setup();
    const { runId, messageId } = await begin(t, (await addBot(t)).botId);
    await stopRun(t, runId);
    await reply(t, messageId, undefined, true);
    expect(await getRun(t, runId)).toMatchObject({ status: "stopped", stoppedBy: "owner" });
  });
});

describe("stopping", () => {
  test("stopRun stops the named run and never a newer one", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const old = await start(t, botId);
    await end(t, old);
    const current = await start(t, botId);
    expect(await stopRun(t, old)).toEqual([]);
    expect(await getRun(t, current)).toMatchObject({ status: "running" });
    expect(await stopRun(t, current)).toEqual([current]);
    expect(await getRun(t, current)).toMatchObject({ status: "stopped", stoppedBy: "owner" });
  });

  test("stopChain reaches the chain from any of its runs and leaves other chains alone", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const second = await alice.mutation(api.bots.create, { projectId, ...FIELDS });
    const root = await start(t, botId);
    await end(t, root);
    const child = await startNext(t, second, root);
    const unrelated = await start(t, (await addBot(t)).botId);
    expect(await stopChain(t, root)).toEqual([child]);
    expect(await getRun(t, root)).toMatchObject({ status: "completed" });
    expect(await getRun(t, unrelated)).toMatchObject({ status: "running" });
  });

  test("stopAll stops every run of the caller's and nobody else's", async () => {
    const { t } = setup();
    const mine = [await start(t, (await addBot(t)).botId), await start(t, (await addBot(t)).botId)];
    const his = await start(t, (await addBot(t, BOB)).botId, { ownerId: BOB });
    expect((await stopAll(t)).sort()).toEqual([...mine].sort());
    for (const runId of mine) expect(await getRun(t, runId)).toMatchObject({ status: "stopped" });
    expect(await getRun(t, his)).toMatchObject({ status: "running" });
  });
});

describe("a run and its message", () => {
  test("openRun creates the bot's conversation and messages once", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    const { runId, ...opened } = await begin(t, botId);
    const { conversationId, messageId } = opened;
    expect(await getRun(t, runId)).toMatchObject({ status: "running", conversationId, messageId });
    expect(await t.run((ctx) => ctx.db.get("conversations", conversationId))).toMatchObject({ projectId, botId, title: "Tidy" });
    expect(await getMessage(t, messageId)).toMatchObject({ role: "assistant", status: "processing", runModel: RUN_MODEL });
    expect(await open(t, runId)).toEqual(opened);
    expect(await t.run((ctx) => ctx.db.query("messages").collect())).toHaveLength(2);
  });

  test("openRun after a stop returns null and creates nothing", async () => {
    const { t } = setup();
    const runId = await start(t, (await addBot(t)).botId);
    await stopRun(t, runId);
    expect(await open(t, runId)).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("messages").collect())).toEqual([]);
  });

  test("a run without a message fails after the timeout; a started one is left alone", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
    const { t } = setup();
    const unstarted = await start(t, (await addBot(t)).botId);
    const { runId } = await begin(t, (await addBot(t)).botId);
    vi.advanceTimersByTime(RUN_START_TIMEOUT_MS - 1);
    await t.finishInProgressScheduledFunctions();
    expect(await getRun(t, unstarted)).toMatchObject({ status: "running" });
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(await getRun(t, unstarted)).toMatchObject({ status: "failed", error: expect.any(String) });
    expect(await getRun(t, runId)).toMatchObject({ status: "running" });
  });

  test("every stop cancels the message and says which one", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    const byOwner = { status: "stopped", stoppedBy: "owner" };
    for (const [stop, how] of [
      [(runId: Id<"botRuns">) => t.mutation(api.botRuns.stopRun, { ...owned, runId }), byOwner],
      [(runId: Id<"botRuns">) => t.mutation(api.botRuns.stopChain, { ...owned, runId }), byOwner],
      [() => t.mutation(api.botRuns.stopAll, owned), byOwner],
      [() => t.mutation(api.botRuns.stopForUserMessage, { internalKey: INTERNAL_KEY, projectId }), { status: "stopped", stoppedBy: "user_message" }],
      [() => removeBot(t, botId), byOwner],
    ] as const) {
      const { runId, messageId } = await begin(t, botId);
      expect(await stop(runId)).toEqual([{ runId, messageId, projectId }]);
      expect(await getRun(t, runId)).toMatchObject(how);
      expect(await getMessage(t, messageId)).toMatchObject({ status: "cancelled" });
    }
  });

  test("the run ends with its message, however that ends", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    for (const [finish, how] of [
      [(id: Id<"messages">) => reply(t, id), { status: "completed" }],
      // The engine's refusal and onFailure both end it this way.
      [(id: Id<"messages">) => reply(t, id, "error"), { status: "failed", error: expect.any(String) }],
      // /api/messages/cancel
      [(messageId: Id<"messages">) => t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" }),
        { status: "stopped", stoppedBy: "owner" }],
      // The sweep of runs that went silent.
      [async () => {
        vi.setSystemTime(Date.now() + DAY_MS);
        await t.mutation(internal.maintenance.failLostMessageRuns, {});
      }, { status: "failed" }],
    ] as const) {
      const { runId, messageId } = await begin(t, botId);
      await finish(messageId);
      expect(await getRun(t, runId)).toMatchObject(how);
      expect(await admitCall(t, messageId)).toBe(false);
    }
  });

  test("a run that couldn't be sent ends with its message, unless it has started", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const unsent = await begin(t, botId);
    expect(await failUnsent(t, unsent.runId)).toBe(true);
    expect(await getRun(t, unsent.runId)).toMatchObject({ status: "failed", error: "not sent" });
    expect(await getMessage(t, unsent.messageId)).toMatchObject({ status: "completed", content: "Sorry" });
    // The event arrived after all: too late.
    expect(await admitCall(t, unsent.messageId)).toBe(false);

    const going = await begin(t, botId);
    await admitCall(t, going.messageId);
    expect(await failUnsent(t, going.runId)).toBe(false);
    expect(await getRun(t, going.runId)).toMatchObject({ status: "running", startedAt: NOON });
    expect(await getMessage(t, going.messageId)).toMatchObject({ status: "processing" });
  });

  test("a bot's runs are never the project's first build and leave it to the user's first run", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    const events = async () =>
      (await t.run((ctx) => ctx.db.query("activationEvents").collect())).flatMap((event): (string | boolean)[][] =>
        event.name === "run_started" || event.name === "run_finished" ? [[event.name, event.props.firstBuild]]
          : event.name === "first_build_started" ? [[event.name]] : []);
    await work(t, botId);
    expect(await events()).toEqual([["run_started", false], ["run_finished", false]]);

    const conversationId = await t.run((ctx) => ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 }));
    for (const firstBuild of [true, false]) {
      const before = (await events()).length;
      await reply(t, await t.mutation(api.system.createMessage, {
        internalKey: INTERNAL_KEY, projectId, conversationId, role: "assistant", content: "", status: "processing",
      }));
      expect((await events()).slice(before)).toEqual([
        ["run_started", firstBuild], ...(firstBuild ? [["first_build_started"]] : []), ["run_finished", firstBuild],
      ]);
    }
  });
});

describe("deletion", () => {
  test("deleting a bot stops its run, keeps the row and leaves the project's other bots", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const other = await alice.mutation(api.bots.create, { projectId, ...FIELDS });
    const runId = await start(t, botId);
    await removeBot(t, other);
    expect(await getRun(t, runId)).toMatchObject({ status: "running" });
    await removeBot(t, botId);
    expect(await getRun(t, runId)).toMatchObject({ status: "stopped", stoppedBy: "owner", botName: "Tidy" });
    // The run reports back after its bot is gone.
    expect(await fail(t, runId)).toBe(false);
  });

  test("deleting a project stops its run at once, then removes its bots and runs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const kept = await addBot(t);
    const runId = await start(t, botId);
    const { runId: keptRun } = await begin(t, kept.botId);

    await alice.mutation(api.projects.remove, { id: projectId });
    expect(await getRun(t, runId)).toMatchObject({ status: "stopped" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await getBot(t, botId)).toBeNull();
    expect(await allRuns(t)).toMatchObject([{ _id: keptRun, status: "running" }]);
    expect(await getBot(t, kept.botId)).not.toBeNull();
    expect(await end(t, runId)).toBe(false);
  });

  test("deleting an account stops its runs at once, then removes its bots and runs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
    const { t } = setup();
    const { botId } = await addBot(t);
    const his = await addBot(t, BOB);
    const runId = await start(t, botId);
    const hisRun = await start(t, his.botId, { ownerId: BOB });
    await open(t, hisRun);

    await t.mutation(internal.users.markDeleted, { clerkUserId: ALICE });
    expect(await getRun(t, runId)).toMatchObject({ status: "stopped" });
    await expect(admit(t, botId)).rejects.toMatchObject(code("NOT_FOUND"));
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await getBot(t, botId)).toBeNull();
    expect(await allRuns(t)).toMatchObject([{ _id: hisRun, status: "running" }]);
  });

  test("deleting an account with more than a page of projects stops every run and marks its sandbox connections", async () => {
    vi.useFakeTimers(); // the scheduled step is run by hand below
    vi.setSystemTime(NOON);
    const { t } = setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < CASCADE_BATCH_SIZE; i++) {
        await ctx.db.insert("projects", { name: `p${i}`, ownerId: ALICE, updatedAt: 1 });
      }
    });
    const { projectId, botId } = await addBot(t);
    const before = await start(t, botId);
    const connectionId = await t.mutation(api.sandboxConnections.create, {
      internalKey: INTERNAL_KEY, userId: ALICE, provider: "e2b", label: "Mine", secretRef: "ref",
      kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i", authTag: "a", maskedPreview: "…",
    });

    await t.mutation(internal.users.markDeleted, { clerkUserId: ALICE });
    expect(await getRun(t, before)).toMatchObject({ status: "stopped" });
    expect(await t.run((ctx) => ctx.db.get("sandboxConnections", connectionId))).toMatchObject({ removingAt: NOON });

    // The last project is still visible, so its bot can start once more.
    const between = await start(t, botId);
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const step = scheduled.find(({ name }) => name.includes("purgeUserData"));
    await t.mutation(internal.users.purgeUserData, step!.args[0]);
    expect(await t.run((ctx) => ctx.db.get("projects", projectId))).toMatchObject({ deletingAt: NOON });
    expect(await getRun(t, between)).toMatchObject({ status: "stopped", stoppedBy: "owner" });
  });
});
