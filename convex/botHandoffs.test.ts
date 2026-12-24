// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { HANDOFF_BRIEF_MAX_LENGTH, MAX_BOT_DEPTH, MISSES_TO_STOP_SCHEDULE, RUN_START_TIMEOUT_MS } from "../src/features/bots/limits";
import { BOT_REFUSALS, HANDOFF_ENDS } from "../src/features/bots/refusals";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const code = (expected: string) => ({ data: { code: expected } });

const FIELDS = {
  instructions: "Work", model: { modelId: "auto" }, toolNames: ["readFiles"], skillKeys: [], connectionIds: [],
  creditsPerRun: 5, creditsPerDay: 1_000, enabled: true,
};

/** Alice's bots A and B in one project; A may hand work to B, and A's run is going. */
const setup = async (t = convexTest(schema, modules), before?: (projectId: Id<"projects">) => Promise<void>) => {
  const alice = t.withIdentity({ subject: ALICE });
  const addProject = (ownerId = ALICE) => t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 }));
  const projectId = await addProject();
  await before?.(projectId);
  const b = await alice.mutation(api.bots.create, { projectId, ...FIELDS, name: "B" });
  const a = await alice.mutation(api.bots.create, { projectId, ...FIELDS, name: "A", handoffBotIds: [b, b] });
  const admit = (botId: Id<"bots">, dedupeKey: string, parentRunId?: Id<"botRuns">, ownerId = ALICE) =>
    t.mutation(api.botRuns.admitBotRun, { internalKey: KEY, botId, ownerId, dedupeKey, parentRunId, trigger: parentRunId ? "handoff" : "manual" });
  const first = await admit(a, "a");
  if (!first.admitted) throw new Error(first.reason);
  const { runId } = first;
  const { messageId, conversationId } = (await t.mutation(api.botRuns.openRun, { internalKey: KEY, runId, runModel: { modelId: "m", label: "M" } }))!;
  const ask = (botId: string = b, brief = "Check it", internalKey = KEY) =>
    t.mutation(api.botHandoffs.request, { internalKey, messageId, botId, brief });
  const end = (more: { outcome?: "error"; stoppedByLimit?: true } = {}) =>
    t.mutation(api.system.updateMessageContent, { internalKey: KEY, messageId, content: "Done", ...more });
  const run = async () => (await t.run((ctx) => ctx.db.get("botRuns", runId))) as Doc<"botRuns">;
  const patchRun = (change: Partial<Doc<"botRuns">>) => t.run((ctx) => ctx.db.patch("botRuns", runId, change));
  const patchBot = (id: Id<"bots">, change: Partial<Doc<"bots">>) => t.run((ctx) => ctx.db.patch("bots", id, change));
  const toStart = () => t.query(api.botHandoffs.toStart, { internalKey: KEY, messageId });
  const policy = async () => {
    const answer = await t.query(api.botPolicy.getForRun, { internalKey: KEY, messageId, conversationId, projectId });
    return answer.allowed ? answer.policy : undefined;
  };
  return { t, alice, addProject, projectId, a, b, runId, messageId, admit, next: () => admit(b, "next", runId), ask, end, run, patchRun, patchBot, toStart, policy };
};

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", KEY);
  vi.stubEnv("BOTS_ENABLED", "true");
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("the bots a bot may hand work to", () => {
  test("are other bots of the same project, each once", async () => {
    const { t, alice, addProject, projectId, a, b } = await setup();
    const picks = async () => (await alice.query(api.bots.get, { botId: a })).handoffBotIds;
    expect(await picks()).toEqual([b]);
    const elsewhere = await alice.mutation(api.bots.create, { projectId: await addProject(), ...FIELDS, name: "C" });
    const his = await t.withIdentity({ subject: BOB })
      .mutation(api.bots.create, { projectId: await addProject(BOB), ...FIELDS, name: "D" });
    const gone = await alice.mutation(api.bots.create, { projectId, ...FIELDS, name: "E" });
    await t.run((ctx) => ctx.db.delete("bots", gone));
    for (const id of [elsewhere, his, gone]) {
      await expect(alice.mutation(api.bots.update, { botId: a, handoffBotIds: [b, id] })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
      await expect(alice.mutation(api.bots.create, { projectId, ...FIELDS, name: "F", handoffBotIds: [id] })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
    await expect(alice.mutation(api.bots.update, { botId: a, handoffBotIds: [a] })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    expect(await picks()).toEqual([b]);
    // Another change keeps them, though one was deleted since.
    await t.run((ctx) => ctx.db.delete("bots", b));
    await alice.mutation(api.bots.update, { botId: a, name: "A2" });
    expect(await picks()).toEqual([b]);
    await alice.mutation(api.bots.update, { botId: a, handoffBotIds: [] });
    expect(await picks()).toEqual([]);
  });

  test("are offered to a run while they are there and on, and never at the last depth", async () => {
    const { t, b, policy, patchBot, patchRun } = await setup();
    expect(await policy()).toMatchObject({ handoffBots: [{ botId: b, name: "B" }] });
    await patchRun({ depth: MAX_BOT_DEPTH });
    expect(await policy()).not.toHaveProperty("handoffBots");
    await patchRun({ depth: MAX_BOT_DEPTH - 1 });
    expect(await policy()).toHaveProperty("handoffBots");
    await patchBot(b, { enabled: false });
    expect(await policy()).not.toHaveProperty("handoffBots");
    await patchBot(b, { enabled: true });
    await t.run((ctx) => ctx.db.delete("bots", b));
    expect(await policy()).not.toHaveProperty("handoffBots");
  });
});

describe("asking for a hand-off", () => {
  test("records one per run, and a repeated step is not a second one", async () => {
    const { b, ask, run } = await setup();
    expect(await ask(b, "  Check it ")).toBeNull();
    const asked = { botId: b, botName: "B", brief: "Check it", status: "waiting" };
    expect((await run()).handoff).toEqual(asked);
    expect(await ask()).toBeNull();
    expect(await ask(b, "Something else")).toMatch(/only once/);
    expect((await run()).handoff).toEqual(asked);
  });

  test("tells the model why it can't", async () => {
    const { a, b, ask, run, patchBot, patchRun } = await setup();
    for (const botId of [a, "nope"]) expect(await ask(botId)).toMatch(/isn't one of the bots/);
    for (const brief of [" ", "x".repeat(HANDOFF_BRIEF_MAX_LENGTH + 1)]) expect(await ask(b, brief)).toMatch(/brief must be 1-2,000/);
    await patchRun({ depth: MAX_BOT_DEPTH });
    expect(await ask()).toMatch(/isn't one of the bots/);
    await patchRun({ depth: 0 });
    await patchBot(a, { handoffBotIds: undefined });
    expect(await ask()).toMatch(/isn't one of the bots/);
    await patchBot(a, { handoffBotIds: [b] });
    await patchRun({ status: "stopped" });
    expect(await ask()).toMatch(/was stopped/);
    expect((await run()).handoff).toBeUndefined();
  });

  test("the server functions need the internal key", async () => {
    const { t, messageId, ask } = await setup();
    const args = { internalKey: "wrong", messageId };
    for (const call of [
      () => ask(undefined, undefined, "wrong"),
      () => t.query(api.botHandoffs.toStart, args),
      () => t.mutation(api.botHandoffs.refuse, { ...args, reason: "x" }),
    ]) await expect(call()).rejects.toMatchObject(code("UNAUTHENTICATED"));
  });
});

describe("when the run ends", () => {
  test("completed, it is ready to start, and admission marks it as started once", async () => {
    const { b, runId, ask, end, run, toStart, next, t } = await setup();
    await ask();
    expect(await toStart()).toBeNull();
    // Not while the first run is still going.
    expect(await next()).toMatchObject({ reason: "project_busy" });
    await end();
    const ready = { parentRunId: runId, ownerId: ALICE, botName: "A", botId: b, brief: "Check it" };
    expect(await toStart()).toEqual(ready);
    const started = await next();
    if (!started.admitted) throw new Error(started.reason);
    expect((await run()).handoff).toMatchObject({ status: "started", runId: started.runId });
    expect(await t.run((ctx) => ctx.db.get("botRuns", started.runId))).toMatchObject({
      botId: b, trigger: "handoff", parentRunId: runId, rootRunId: runId, depth: 1, reservedCredits: 5,
    });
    // A retry gets the same run back, and can still find what to send.
    expect(await next()).toMatchObject({ existing: true, runId: started.runId });
    expect(await toStart()).toEqual(ready);
    // A late refusal or the timeout doesn't undo it.
    await t.mutation(api.botHandoffs.refuse, { internalKey: KEY, messageId: (await run()).messageId!, reason: "late" });
    expect((await run()).handoff).toMatchObject({ status: "started" });
  });

  test.each<[string, (s: Awaited<ReturnType<typeof setup>>) => Promise<unknown>]>([
    ["failed", ({ end }) => end({ outcome: "error" })],
    ["ended by its limit", ({ end }) => end({ stoppedByLimit: true })],
    ["stopped by its owner", ({ t, runId }) => t.mutation(api.botRuns.stopRun, { internalKey: KEY, ownerId: ALICE, runId })],
    ["stopped with everything", ({ t }) => t.mutation(api.botRuns.stopAll, { internalKey: KEY, ownerId: ALICE })],
    ["stopped by a user's message", ({ t, projectId }) => t.mutation(api.botRuns.stopForUserMessage, { internalKey: KEY, projectId })],
    ["lost its bot", ({ t, a }) => t.mutation(api.bots.remove, { internalKey: KEY, ownerId: ALICE, botId: a })],
  ])("%s, it hands nothing on and says so", async (_name, finish) => {
    const s = await setup();
    await s.ask();
    await finish(s);
    expect((await s.run()).handoff).toMatchObject({ status: "refused", reason: HANDOFF_ENDS.incomplete });
    expect(await s.toStart()).toBeNull();
    expect(await s.next()).toMatchObject({ admitted: false });
  });

  test.each<[string, (s: Awaited<ReturnType<typeof setup>>) => Promise<unknown>]>([
    ["Stop", ({ t, runId }) => t.mutation(api.botRuns.stopRun, { internalKey: KEY, ownerId: ALICE, runId })],
    ["Stop chain", ({ t, runId }) => t.mutation(api.botRuns.stopChain, { internalKey: KEY, ownerId: ALICE, runId })],
    ["Stop all", ({ t }) => t.mutation(api.botRuns.stopAll, { internalKey: KEY, ownerId: ALICE })],
  ])("%s between the two runs keeps the next one from starting", async (_name, stop) => {
    const s = await setup();
    await s.ask();
    await s.end();
    expect(await stop(s)).toEqual([]);
    const { status, handoff } = await s.run();
    expect(status).toBe("completed");
    expect(handoff).toMatchObject({ status: "refused", reason: HANDOFF_ENDS.stopped });
    expect(await s.toStart()).toBeNull();
    expect(await s.next()).toMatchObject({ reason: "handoff_not_allowed" });
  });

  test("Stop all leaves another owner's hand-off alone", async () => {
    const { t, ask, end, run } = await setup();
    await ask();
    await end();
    await t.mutation(api.botRuns.stopAll, { internalKey: KEY, ownerId: BOB });
    expect((await run()).handoff).toMatchObject({ status: "waiting" });
  });

  test("Stop chain after the next run started stops that one", async () => {
    const { t, projectId, runId, ask, end, next } = await setup();
    await ask();
    await end();
    const started = await next();
    if (!started.admitted) throw new Error(started.reason);
    expect(await t.mutation(api.botRuns.stopChain, { internalKey: KEY, ownerId: ALICE, runId })).toEqual([{ runId: started.runId, projectId }]);
  });

  test("nobody starting it, it is given up after the timeout; a started one is left alone", async () => {
    const [lost, going] = [await setup(), await setup()];
    for (const { ask, end } of [lost, going]) {
      await ask();
      await end();
    }
    await going.next();
    vi.advanceTimersByTime(RUN_START_TIMEOUT_MS - 1);
    for (const { t } of [lost, going]) await t.finishInProgressScheduledFunctions();
    expect((await lost.run()).handoff).toMatchObject({ status: "waiting" });
    vi.advanceTimersByTime(1);
    for (const { t } of [lost, going]) await t.finishInProgressScheduledFunctions();
    expect((await lost.run()).handoff).toMatchObject({ status: "refused", reason: HANDOFF_ENDS.unstarted });
    expect(await lost.next()).toMatchObject({ reason: "handoff_not_allowed" });
    expect((await going.run()).handoff).toMatchObject({ status: "started" });
  });
});

describe("admission checks again", () => {
  test.each<[string, keyof typeof BOT_REFUSALS, (s: Awaited<ReturnType<typeof setup>>) => Promise<unknown>]>([
    ["the permission was withdrawn", "handoff_not_allowed", ({ a, patchBot }) => patchBot(a, { handoffBotIds: [] })],
    ["the first bot was deleted", "handoff_not_allowed", ({ t, a }) => t.run((ctx) => ctx.db.delete("bots", a))],
    ["the run asked for another bot", "handoff_not_allowed", async ({ a, run, patchRun }) =>
      patchRun({ handoff: { ...(await run()).handoff!, botId: a } })],
    ["the run asked for nothing", "handoff_not_allowed", ({ patchRun }) => patchRun({ handoff: undefined })],
    ["the next bot was switched off", "bot_disabled", ({ b, patchBot }) => patchBot(b, { enabled: false })],
    ["its daily credits are used up", "daily_credits", ({ b, patchBot }) => patchBot(b, { creditsPerDay: 4 })],
    ["the chain is as deep as it may be", "depth_limit", ({ patchRun }) => patchRun({ depth: MAX_BOT_DEPTH })],
    ["bots were switched off", "bots_off", async () => vi.stubEnv("BOTS_ENABLED", "")],
  ])("after the run completed: %s", async (_name, reason, change) => {
    const s = await setup();
    await s.ask();
    await s.end();
    await change(s);
    expect(await s.next()).toMatchObject({ admitted: false, reason });
    expect(await s.t.run((ctx) => ctx.db.query("botRuns").collect())).toHaveLength(1);
  });

  test("another owner's run can't be handed on", async () => {
    const { t, addProject, admit, runId, ask, end } = await setup();
    await ask();
    await end();
    const his = await t.withIdentity({ subject: BOB })
      .mutation(api.bots.create, { projectId: await addProject(BOB), ...FIELDS, name: "D" });
    await expect(admit(his, "x", runId, BOB)).rejects.toMatchObject(code("NOT_FOUND"));
  });
});

describe("a bot that doesn't finish what it is handed", () => {
  type End = "completed" | "failed" | "limit" | "unstarted" | "owner" | "user_message";
  type Trigger = NonNullable<Doc<"botRuns">["trigger"]>;
  /** A's run is over, and `work` gives B runs of its own, started by any trigger. */
  const setupB = async () => {
    const s = await setup();
    const { t, b, runId, patchRun } = s;
    await s.end();
    let key = 0;
    const admit = async (trigger: Trigger) => {
      if (trigger === "schedule") {
        await s.patchBot(b, { schedule: { every: "day", time: "13:00", timeZone: "UTC", misses: 0, nextRunAt: Date.now() + 1 } });
      }
      if (trigger === "handoff") await patchRun({ handoff: { botId: b, botName: "B", brief: "Go on", status: "waiting" } });
      // The chain's own limit isn't what is tested here.
      await t.run(async (ctx) => {
        for (const run of await ctx.db.query("botRuns").collect()) if (run._id !== runId) await ctx.db.patch("botRuns", run._id, { rootRunId: undefined });
      });
      return await t.mutation(api.botRuns.admitBotRun, {
        internalKey: KEY, botId: b, ownerId: ALICE, dedupeKey: `b-${key++}`, trigger, ...(trigger === "handoff" ? { parentRunId: runId } : {}),
      });
    };
    const work = async (end: End, trigger: Trigger = "handoff") => {
      const run = await admit(trigger);
      if (!run.admitted) throw new Error(run.reason);
      if (end !== "unstarted") await t.run((ctx) => ctx.db.patch("botRuns", run.runId, { startedAt: Date.now() }));
      await t.mutation(api.botRuns.endRun, {
        internalKey: KEY, runId: run.runId,
        end: end === "completed" ? { status: "completed" }
          : end === "failed" || end === "unstarted" ? { status: "failed", error: "boom" }
            : { status: "stopped", stoppedBy: end },
      });
    };
    const bot = () => s.alice.query(api.bots.get, { botId: b });
    const misses = async () => (await bot()).handoffMisses ?? 0;
    return { ...s, admit, work, bot, misses };
  };
  const LIMIT = MISSES_TO_STOP_SCHEDULE;

  test.each<End[]>([["limit", "limit", "limit"], ["unstarted", "unstarted", "unstarted"], ["failed", "limit", "unstarted"]])(
    "gets no more after three in a row: %s, %s, %s", async (...ends) => {
      const { b, admit, work, bot, misses, ask, patchRun } = await setupB();
      await patchRun({ depth: 0 });
      for (const end of ends.slice(1)) await work(end);
      expect(await misses()).toBe(LIMIT - 1);
      await work(ends[0]);
      expect(await bot()).toMatchObject({ enabled: true, handoffMisses: LIMIT });
      expect(await admit("handoff")).toEqual({ admitted: false, reason: "handoff_paused", message: BOT_REFUSALS.handoff_paused });
      // Its other starts go on.
      await patchRun({ handoff: undefined, status: "running" });
      expect(await ask(b)).toMatch(/isn't one of the bots/);
      await patchRun({ status: "completed" });
      await work("limit", "schedule");
      await work("limit", "manual");
      expect(await misses()).toBe(LIMIT);
    });

  test("isn't offered to other bots while hand-offs to it are paused", async () => {
    const { b, policy, patchBot } = await setup();
    await patchBot(b, { handoffMisses: LIMIT - 1 });
    expect(await policy()).toHaveProperty("handoffBots");
    await patchBot(b, { handoffMisses: LIMIT });
    expect(await policy()).not.toHaveProperty("handoffBots");
  });

  test("a start that was admitted before the pause gets its run back", async () => {
    const { b, ask, end, next, patchBot } = await setup();
    await ask();
    await end();
    const started = await next();
    await patchBot(b, { handoffMisses: LIMIT });
    expect(await next()).toMatchObject({ existing: true, runId: started.admitted && started.runId });
  });

  test("stops by the owner or a message, and runs of another start that don't complete, count neither way", async () => {
    const { work, misses } = await setupB();
    await work("limit");
    await work("limit");
    for (const end of ["owner", "user_message"] as const) await work(end);
    for (const trigger of ["manual", "schedule"] as const) for (const end of ["limit", "unstarted"] as const) await work(end, trigger);
    expect(await misses()).toBe(LIMIT - 1);
  });

  test("a completed run starts the count again, unless its schedule started it", async () => {
    const { work, misses, patchBot, b } = await setupB();
    for (const trigger of ["handoff", "manual"] as const) {
      await patchBot(b, { handoffMisses: LIMIT - 1 });
      await work("completed", "schedule");
      expect(await misses()).toBe(LIMIT - 1);
      await work("completed", trigger);
      expect(await misses()).toBe(0);
    }
  });

  test("once paused, a completed run by hand or saving the bot lets it have work again", async () => {
    const { alice, admit, work, misses, patchBot, b } = await setupB();
    await patchBot(b, { handoffMisses: LIMIT });
    await work("completed", "manual");
    expect(await misses()).toBe(0);
    await patchBot(b, { handoffMisses: LIMIT });
    await alice.mutation(api.bots.update, { botId: b, creditsPerRun: 9 });
    expect(await misses()).toBe(0);
    expect(await admit("handoff")).toMatchObject({ admitted: true });
  });
});

describe("a user between the two runs", () => {
  const cancel = ({ t, messageId }: Awaited<ReturnType<typeof setup>>, status: "cancelled" | "completed" = "cancelled") =>
    t.mutation(api.system.updateMessageStatus, { internalKey: KEY, messageId, status });

  test("a Stop in the chat that lands just after the run completed ends the hand-off", async () => {
    const s = await setup();
    await s.ask();
    await s.end();
    await cancel(s, "completed");
    expect((await s.run()).handoff).toMatchObject({ status: "waiting" });
    await cancel(s);
    expect(await s.run()).toMatchObject({ status: "completed", handoff: { status: "refused", reason: HANDOFF_ENDS.stopped } });
    expect(await s.t.run((ctx) => ctx.db.get("messages", s.messageId))).toMatchObject({ status: "completed", content: "Done" });
    expect(await s.next()).toMatchObject({ reason: "handoff_not_allowed" });
  });

  /** A chat message and its reply, which is over. */
  const write = ({ t, projectId }: Awaited<ReturnType<typeof setup>>) => t.run(async (ctx) => {
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    await ctx.db.insert("messages", { projectId, conversationId, role: "user", content: "Change it" });
    await ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "Changed", status: "completed" });
  });

  test("a chat message since the first run keeps the next bot from starting, also once its reply is over", async () => {
    const s = await setup();
    await s.ask();
    await s.end();
    vi.advanceTimersByTime(1_000);
    await write(s);
    expect(await s.next()).toEqual({ admitted: false, reason: "newer_message", message: BOT_REFUSALS.newer_message });
  });

  test("so does one that waits for the first run's end", async () => {
    const s = await setup();
    await s.ask();
    await s.t.run(async (ctx) => {
      const conversationId = await ctx.db.insert("conversations", { projectId: s.projectId, title: "Chat", updatedAt: 1 });
      await ctx.db.insert("queuedMessages", { projectId: s.projectId, conversationId, content: "Change it", position: 1, version: 0 });
    });
    await s.end();
    expect(await s.next()).toMatchObject({ admitted: false, reason: "newer_message" });
  });

  test("older messages, those of another project and other bots' runs don't", async () => {
    const t = convexTest(schema, modules);
    const s = await setup(t, async (projectId) => {
      await write({ t, projectId } as Awaited<ReturnType<typeof setup>>);
      vi.advanceTimersByTime(1_000);
    });
    await s.ask();
    await s.end();
    vi.advanceTimersByTime(1_000);
    await write({ ...s, projectId: await s.addProject() });
    const other = await s.alice.mutation(api.bots.create, { projectId: s.projectId, ...FIELDS, name: "C" });
    const run = await s.admit(other, "c");
    if (!run.admitted) throw new Error(run.reason);
    await t.mutation(api.botRuns.openRun, { internalKey: KEY, runId: run.runId, runModel: { modelId: "m", label: "M" } });
    await t.mutation(api.botRuns.stopRun, { internalKey: KEY, ownerId: ALICE, runId: run.runId });
    expect(await s.next()).toMatchObject({ admitted: true });
  });

  test("a start by hand or on a schedule isn't held up by one", async () => {
    const s = await setup();
    await s.end();
    vi.advanceTimersByTime(1_000);
    await write(s);
    expect(await s.admit(s.b, "by hand")).toMatchObject({ admitted: true });
  });
});
