// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { HANDOFF_BRIEF_MAX_LENGTH, MAX_BOT_DEPTH, RUN_START_TIMEOUT_MS } from "../src/features/bots/limits";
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
const setup = async () => {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: ALICE });
  const addProject = (ownerId = ALICE) => t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 }));
  const projectId = await addProject();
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
    const { t, runId, ask, end, next } = await setup();
    await ask();
    await end();
    const started = await next();
    if (!started.admitted) throw new Error(started.reason);
    expect(await t.mutation(api.botRuns.stopChain, { internalKey: KEY, ownerId: ALICE, runId })).toEqual([{ runId: started.runId }]);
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
