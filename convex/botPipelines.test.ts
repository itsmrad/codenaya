// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { MAX_PIPELINES_PER_PROJECT, MAX_RUNS_PER_PIPELINE, RUN_START_TIMEOUT_MS } from "../src/features/bots/limits";
import { BOT_REFUSALS, HANDOFF_ENDS } from "../src/features/bots/refusals";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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

const stagesOf = (botIds: Id<"bots">[]) => botIds.map((botId, i) => ({ botId, instruction: `Task ${i + 1}` }));

/** Alice's bots Write, Check and Polish, and a pipeline of them that is switched on. */
const setup = async () => {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: ALICE });
  const bob = t.withIdentity({ subject: BOB });
  const addProject = (ownerId = ALICE) => t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 }));
  const projectId = await addProject();
  const addBot = (name: string, of = projectId) => alice.mutation(api.bots.create, { projectId: of, ...FIELDS, name });
  const bots = [await addBot("Write"), await addBot("Check"), await addBot("Polish")];
  const pipelineId = await alice.mutation(api.botPipelines.create, { projectId, name: "Release", stages: stagesOf(bots) });
  await alice.mutation(api.botPipelines.update, { pipelineId, enabled: true });

  const view = async () => (await alice.query(api.botPipelines.list, { projectId }))[0].run;
  const begin = (requestId = "click", ownerId = ALICE) =>
    t.mutation(api.botPipelines.begin, { internalKey: KEY, ownerId, pipelineId, requestId });
  const open = async (runId: Id<"botRuns">) =>
    (await t.mutation(api.botRuns.openRun, { internalKey: KEY, runId, runModel: { modelId: "m", label: "M" } }))!.messageId;
  /** What the start route does. */
  const start = async (requestId?: string) => {
    const begun = await begin(requestId);
    if ("refused" in begun) throw new Error(begun.refused);
    const run = await t.mutation(api.botRuns.admitBotRun, {
      internalKey: KEY, ownerId: ALICE, botId: begun.botId, pipelineRunId: begun.pipelineRunId, dedupeKey: `pipeline:${begun.pipelineRunId}`, trigger: "manual",
    });
    if (!run.admitted) throw new Error(run.reason);
    return { pipelineRunId: begun.pipelineRunId, runId: run.runId, messageId: await open(run.runId) };
  };
  const finish = (messageId: Id<"messages">, content = "Done", more: { outcome?: "error" } = {}) =>
    t.mutation(api.system.updateMessageContent, { internalKey: KEY, messageId, content, ...more });
  const approve = (pipelineRunId: string, runId: string, more: { note?: string; ownerId?: string; sendBack?: true } = {}) =>
    t.mutation(api.botPipelines.decide, { internalKey: KEY, ownerId: ALICE, pipelineRunId, runId, ...more });
  /** What `runHandoff` does with an approval. */
  const next = async (messageId: Id<"messages">) => {
    const handoff = (await t.query(api.botHandoffs.toStart, { internalKey: KEY, messageId }))!;
    const run = await t.mutation(api.botRuns.admitBotRun, {
      internalKey: KEY, ownerId: ALICE, botId: handoff.botId, parentRunId: handoff.parentRunId, dedupeKey: `handoff:${handoff.parentRunId}`, trigger: "handoff",
    });
    if (!run.admitted) await t.mutation(api.botHandoffs.refuse, { internalKey: KEY, messageId, reason: run.message });
    return run;
  };
  const write = () => t.run(async (ctx) => {
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    await ctx.db.insert("messages", { conversationId, projectId, role: "user", content: "Hi" });
  });
  const taskOf = async (messageId: Id<"messages">) => {
    const { conversationId } = (await t.run((ctx) => ctx.db.get("messages", messageId)))!;
    const answer = await t.query(api.botPolicy.getForRun, { internalKey: KEY, messageId, conversationId, projectId });
    return answer.allowed ? answer.policy.stageTask : answer;
  };
  return { t, alice, bob, addProject, taskOf, addBot, projectId, bots, pipelineId, view, begin, open, start, finish, approve, next, write };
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

describe("setting up a pipeline", () => {
  test("starts switched off, with two to six stages of its project's bots", async () => {
    const { alice, projectId, bots: [a, b, c], addProject, addBot } = await setup();
    const create = (botIds: Id<"bots">[], name = "P") => alice.mutation(api.botPipelines.create, { projectId, name, stages: stagesOf(botIds) });
    await create([a, b]);
    expect((await alice.query(api.botPipelines.list, { projectId }))[1]).toMatchObject({ name: "P", enabled: false, run: null });
    const elsewhere = await addBot("Other", await addProject());
    for (const wrong of [[a], [a, b, c, a, b, c, a], [a, elsewhere]]) await expect(create(wrong)).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    await expect(create([a, b], " ")).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    for (const instruction of [" ", "x".repeat(1_001), `Use sk_live_${"a1B2".repeat(8)}`]) {
      await expect(alice.mutation(api.botPipelines.create, { projectId, name: "P", stages: [...stagesOf([a]), { botId: b, instruction }] }))
        .rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
    await create([a, b, c, a, b, c]);
    for (let i = 3; i < MAX_PIPELINES_PER_PROJECT; i++) await create([a, b]);
    await expect(create([a, b])).rejects.toMatchObject(code("LIMIT_EXCEEDED"));
  });

  test("refuses another user everywhere", async () => {
    const { t, bob, projectId, bots, pipelineId, begin, start, finish, approve } = await setup();
    const { pipelineRunId, runId, messageId } = await start();
    await finish(messageId);
    const refused = [
      () => bob.mutation(api.botPipelines.update, { pipelineId, enabled: false }),
      () => bob.mutation(api.botPipelines.remove, { pipelineId }),
      () => bob.mutation(api.botPipelines.end, { pipelineRunId }),
      () => begin("bob", BOB),
      () => approve(pipelineRunId, runId, { ownerId: BOB }),
    ];
    await expect(bob.query(api.botPipelines.list, { projectId })).rejects.toMatchObject(code("FORBIDDEN"));
    await expect(bob.mutation(api.botPipelines.create, { projectId, name: "P", stages: stagesOf(bots) })).rejects.toMatchObject(code("FORBIDDEN"));
    for (const call of refused) await expect(call()).rejects.toMatchObject(code("NOT_FOUND"));
    await expect(t.query(api.botPipelines.list, { projectId })).rejects.toThrow();
    await expect(t.mutation(api.botPipelines.begin, { internalKey: "wrong", ownerId: ALICE, pipelineId, requestId: "x" })).rejects.toThrow();
  });
});

describe("a pipeline run", () => {
  test("waits for an approval after each stage and hands the reply on", async () => {
    const { t, view, start, finish, approve, next, open, taskOf } = await setup();
    const first = await start();
    expect(await view()).toMatchObject({ state: "running", stages: [{ name: "Write", runId: first.runId }, { name: "Check" }, { name: "Polish" }] });
    // Nothing to approve while the stage runs.
    expect(await approve(first.pipelineRunId, first.runId)).toBeNull();
    await finish(first.messageId, "Wrote the page.");
    expect((await view())?.state).toBe("waiting");
    // Nothing starts by itself, however long it takes.
    await vi.advanceTimersByTimeAsync(7 * 24 * 3_600_000);
    expect((await view())?.state).toBe("waiting");

    expect(await approve(first.pipelineRunId, first.runId, { note: "Mind the footer" })).toEqual({ messageId: first.messageId });
    expect((await view())?.state).toBe("starting");
    // A second click starts nothing more.
    expect(await approve(first.pipelineRunId, first.runId)).toBeNull();
    const handoff = await t.query(api.botHandoffs.toStart, { internalKey: KEY, messageId: first.messageId });
    expect(handoff?.brief).toBe("Its reply:\nWrote the page.");
    const second = await next(first.messageId);
    if (!second.admitted) throw new Error(second.reason);
    const secondMessage = await open(second.runId);
    // The owner's words reach the bot as theirs, not as data from the bot before it.
    expect(await taskOf(secondMessage)).toEqual({ instruction: "Task 2", note: "Mind the footer" });
    await finish(secondMessage);
    // A late click on the first stage doesn't approve the second.
    expect(await approve(first.pipelineRunId, first.runId)).toBeNull();
    await approve(first.pipelineRunId, second.runId);
    const third = await next(secondMessage);
    if (!third.admitted) throw new Error(third.reason);
    await finish(await open(third.runId));
    expect(await view()).toMatchObject({ state: "completed", stages: [{ runId: first.runId }, { runId: second.runId }, { runId: third.runId }] });
  });

  test("goes through all of six stages, though bots hand work on only twice by themselves", async () => {
    const { t, alice, projectId, pipelineId, bots: [a, b], start, finish, approve, next, open } = await setup();
    await alice.mutation(api.botPipelines.update, { pipelineId, stages: stagesOf([a, b, a, b, a, b]) });
    const { pipelineRunId, ...first } = await start();
    let { runId, messageId } = first;
    for (let stage = 1; stage < 6; stage++) {
      await finish(messageId);
      await approve(pipelineRunId, runId);
      const run = await next(messageId);
      if (!run.admitted) throw new Error(run.reason);
      runId = run.runId;
      messageId = await open(runId);
    }
    await finish(messageId);
    expect((await alice.query(api.botPipelines.list, { projectId }))[0].run?.state).toBe("completed");
    expect((await t.run((ctx) => ctx.db.get("botRuns", runId)))?.depth).toBe(0);
  });

  test("does a stage again when it is sent back with a note, a limited number of times", async () => {
    const { view, start, finish, approve, next, open, taskOf } = await setup();
    let { runId, messageId } = await start();
    const pipelineRunId = (await view())!._id;
    await finish(messageId);
    await expect(approve(pipelineRunId, runId, { sendBack: true, note: " " })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    await expect(approve(pipelineRunId, runId, { note: `sk_live_${"a1B2".repeat(8)}` })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    let sentBack = 0;
    while ((await view())!.canSendBack) {
      await approve(pipelineRunId, runId, { sendBack: true, note: "Shorter" });
      const again = await next(messageId);
      if (!again.admitted) throw new Error(again.reason);
      sentBack++;
      runId = again.runId;
      messageId = await open(runId);
      expect(await taskOf(messageId)).toEqual({ instruction: "Task 1", note: "Shorter", sentBack: true });
      await finish(messageId);
      expect(await view()).toMatchObject({ state: "waiting", stages: [{ runId }, { name: "Check" }, { name: "Polish" }] });
    }
    expect(sentBack).toBe(MAX_RUNS_PER_PIPELINE - 3);
    await expect(approve(pipelineRunId, runId, { sendBack: true, note: "Again" })).rejects.toMatchObject(code("LIMIT_EXCEEDED"));
    // What is left is enough to finish.
    for (let stage = 1; stage < 3; stage++) {
      await approve(pipelineRunId, runId);
      const run = await next(messageId);
      if (!run.admitted) throw new Error(run.reason);
      runId = run.runId;
      messageId = await open(runId);
      await finish(messageId);
    }
    expect((await view())?.state).toBe("completed");
  });

  test("is the only one going in its project", async () => {
    const { t, alice, projectId, bots, start, finish } = await setup();
    const other = await alice.mutation(api.botPipelines.create, { projectId, name: "Other", stages: stagesOf(bots) });
    await alice.mutation(api.botPipelines.update, { pipelineId: other, enabled: true });
    const beginOther = () => t.mutation(api.botPipelines.begin, { internalKey: KEY, ownerId: ALICE, pipelineId: other, requestId: "other" });
    const { pipelineRunId, messageId } = await start();
    await finish(messageId);
    expect(await beginOther()).toEqual({ refused: 'The pipeline "Release" is still going. Finish or end it first.' });
    await alice.mutation(api.botPipelines.end, { pipelineRunId });
    expect(await beginOther()).toHaveProperty("pipelineRunId");
  });

  test("gives its bots no hand-off of their own", async () => {
    const { t, alice, bots: [a, b], projectId, start } = await setup();
    await alice.mutation(api.bots.update, { botId: a, handoffBotIds: [b] });
    const { messageId } = await start();
    const conversationId = (await t.run((ctx) => ctx.db.get("messages", messageId)))!.conversationId;
    const answer = await t.query(api.botPolicy.getForRun, { internalKey: KEY, messageId, conversationId, projectId });
    expect(answer.allowed && answer.policy).not.toHaveProperty("handoffBots");
  });

  test("goes on after a message from before the approval, but not after one from since", async () => {
    const { view, start, finish, approve, next, write } = await setup();
    const { pipelineRunId, runId, messageId } = await start();
    await finish(messageId);
    await write();
    vi.advanceTimersByTime(1_000);
    await approve(pipelineRunId, runId);
    vi.advanceTimersByTime(1_000);
    await write();
    expect(await next(messageId)).toMatchObject({ admitted: false, reason: "newer_message" });
    expect(await view()).toMatchObject({ state: "waiting", reason: BOT_REFUSALS.newer_message });
    // The owner can approve again.
    vi.advanceTimersByTime(1_000);
    await approve(pipelineRunId, runId);
    expect(await next(messageId)).toMatchObject({ admitted: true });
  });

  test("can be approved again when the start was lost", async () => {
    const { t, view, start, finish, approve } = await setup();
    const { pipelineRunId, runId, messageId } = await start();
    await finish(messageId);
    await approve(pipelineRunId, runId);
    vi.advanceTimersByTime(RUN_START_TIMEOUT_MS);
    await t.finishInProgressScheduledFunctions();
    expect(await view()).toMatchObject({ state: "waiting", reason: HANDOFF_ENDS.unstarted });
    expect(await approve(pipelineRunId, runId)).toEqual({ messageId });
  });

  test("is over when its owner ends it, and starts nothing from an approval in flight", async () => {
    const { alice, view, start, begin, finish, approve } = await setup();
    const { pipelineRunId, runId, messageId } = await start();
    await expect(alice.mutation(api.botPipelines.end, { pipelineRunId })).rejects.toMatchObject(code("CONFLICT"));
    await finish(messageId);
    expect(await begin("again")).toHaveProperty("refused");
    await approve(pipelineRunId, runId);
    await alice.mutation(api.botPipelines.end, { pipelineRunId });
    expect((await view())?.state).toBe("ended");
    expect(await approve(pipelineRunId, runId)).toBeNull();
    expect(await begin("again")).toHaveProperty("pipelineRunId");
  });

  test.each([
    { how: "failed", outcome: "error" as const },
    { how: "stopped", outcome: undefined },
  ])("is over when a stage $how", async ({ how, outcome }) => {
    const { t, view, start, finish, approve } = await setup();
    const { pipelineRunId, runId, messageId } = await start();
    if (outcome) await finish(messageId, "Oh no", { outcome });
    else await t.mutation(api.botRuns.stopAll, { internalKey: KEY, ownerId: ALICE });
    expect((await view())?.state).toBe(how);
    expect(await approve(pipelineRunId, runId)).toBeNull();
  });

  test("starts once per click, and only while it is on", async () => {
    const { t, alice, pipelineId, begin, view } = await setup();
    const first = await begin();
    expect(await begin()).toEqual(first);
    expect((await view())?.state).toBe("starting");
    if ("refused" in first) throw new Error(first.refused);
    await t.mutation(api.botPipelines.discard, { internalKey: KEY, pipelineRunId: first.pipelineRunId });
    expect(await view()).toBeNull();
    await alice.mutation(api.botPipelines.update, { pipelineId, enabled: false });
    expect(await begin("other")).toEqual({ refused: "This pipeline is switched off." });
  });

  test("goes with its pipeline, and an approval in flight starts nothing", async () => {
    const { t, alice, pipelineId, projectId, start, finish, approve } = await setup();
    const { pipelineRunId, runId, messageId } = await start();
    await finish(messageId);
    await approve(pipelineRunId, runId);
    await alice.mutation(api.botPipelines.remove, { pipelineId });
    expect(await alice.query(api.botPipelines.list, { projectId })).toEqual([]);
    expect(await t.query(api.botHandoffs.toStart, { internalKey: KEY, messageId })).toBeNull();
  });
});
