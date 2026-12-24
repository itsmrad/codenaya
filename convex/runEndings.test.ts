// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LOST_RUN_MS, STALLED_RUN_MS, lastRunActivity, turnHeartbeat } from "../src/features/conversations/agent-steps";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const START = 1_000;
const END = 5_000;

const setup = () => convexTest(schema, modules);
type TestConvex = ReturnType<typeof setup>;

const read = { id: "read", kind: "tool" as const, tool: "readFiles", targets: ["a.ts"], status: "done" as const, startedAt: START, endedAt: START + 1 };
const write = { id: "write", kind: "tool" as const, tool: "writeFiles", targets: ["src/App.tsx"], status: "running" as const, startedAt: START + 2 };

/**
 * A reply with one finished and one open step, on the message itself as in a
 * run from before `runLive`; `seedLive` puts them on the live row.
 */
const seedReply = (t: TestConvex, fields: Partial<Doc<"messages">> = {}) =>
  t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "user_alice", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    return await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing", steps: [read, write], ...fields,
    });
  });
const seedLive = async (t: TestConvex) => {
  const messageId = await seedReply(t, { steps: undefined });
  await t.mutation(api.system.upsertMessageSteps, { internalKey: INTERNAL_KEY, messageId, steps: [read, write] });
  return messageId;
};
const liveRows = (t: TestConvex) => t.run((ctx) => ctx.db.query("runLive").collect());
const get = (t: TestConvex, messageId: Id<"messages">) => t.run((ctx) => ctx.db.get("messages", messageId));

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe.each([
  { from: "its live row", seed: seedLive },
  { from: "the message, for a run without a live row", seed: seedReply },
])("a reply's ending closes the open steps of $from", ({ seed }) => {
  const stopped = { ...write, status: "error", error: "Stopped", endedAt: END };
  const interrupted = { ...write, status: "error", error: "Interrupted", endedAt: END };
  const content = (t: TestConvex, messageId: Id<"messages">, fields: object = {}) =>
    t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Reply", ...fields });
  const status = (t: TestConvex, messageId: Id<"messages">, value: "completed" | "cancelled") =>
    t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: value });

  test.each([
    { name: "cancelled", end: (t: TestConvex, id: Id<"messages">) => status(t, id, "cancelled"), step: stopped, outcome: "cancelled" },
    { name: "completed by status", end: (t: TestConvex, id: Id<"messages">) => status(t, id, "completed"), step: stopped, outcome: "ok" },
    { name: "completed with a reply", end: (t: TestConvex, id: Id<"messages">) => content(t, id), step: stopped, outcome: "ok" },
    { name: "failed", end: (t: TestConvex, id: Id<"messages">) => content(t, id, { outcome: "error" }), step: interrupted, outcome: "error" },
    { name: "stuck", end: (t: TestConvex, id: Id<"messages">) => content(t, id, { stuck: { reason: "repeated-write" } }), step: interrupted, outcome: "error" },
  ])("$name", async ({ end, step, outcome }) => {
    const t = setup();
    const messageId = await seed(t);
    vi.setSystemTime(END);
    await end(t, messageId);

    const message = await get(t, messageId);
    expect(message).toMatchObject({ status: outcome === "cancelled" ? "cancelled" : "completed", completedAt: END });
    // The finished step keeps its own result and times.
    expect(message?.steps).toEqual([read, step]);
    expect(await liveRows(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("activationEvents").collect())).toMatchObject([
      { name: "run_finished", props: { outcome } },
    ]);
  });

  test("lost, as of its last activity", async () => {
    const t = setup();
    const messageId = await seed(t);
    vi.setSystemTime(START + LOST_RUN_MS + 60_000);
    await t.mutation(internal.maintenance.failLostMessageRuns, {});
    expect((await get(t, messageId))?.steps).toEqual([read, { ...interrupted, endedAt: write.startedAt }]);
    expect(await liveRows(t)).toEqual([]);
  });

  test("a reply without steps gets none", async () => {
    const t = setup();
    const messageId = await seedReply(t, { steps: undefined });
    await status(t, messageId, "cancelled");
    expect(await get(t, messageId)).not.toHaveProperty("steps");
  });
});

describe("why a run ended", () => {
  const content = (t: TestConvex, messageId: Id<"messages">, fields: object) =>
    t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Reply", ...fields });

  test("is stored on the reply, and changes neither its outcome nor what it was charged", async () => {
    const run = async (fields: object) => {
      const t = setup();
      const messageId = await seedReply(t);
      await t.mutation(api.credits.recordRunUsage, {
        internalKey: INTERNAL_KEY, messageId, source: "platform",
        inputTokens: 1_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.1,
      });
      await content(t, messageId, fields);
      const { ending, status } = (await get(t, messageId))!;
      return {
        ending, status,
        events: (await t.run((ctx) => ctx.db.query("activationEvents").collect())).map((event) => ("props" in event ? event.props : event.name)),
        charged: (await t.run((ctx) => ctx.db.query("creditAccounts").collect())).map(({ periodUsed }) => periodUsed),
      };
    };
    expect((await run({})).charged).toEqual([expect.any(Number)]);
    for (const ending of ["step_limit", "cut_off", "credits"] as const) {
      expect(await run({ ending })).toEqual({ ...(await run({})), ending });
    }
    expect(await run({ outcome: "error", ending: "key" })).toEqual({ ...(await run({ outcome: "error" })), ending: "key" });
  });

  test("a lost run says so, and a reply that simply finished has none", async () => {
    const t = setup();
    const done = await seedReply(t);
    await content(t, done, {});
    const lost = await seedReply(t);
    vi.setSystemTime(START + LOST_RUN_MS + 60_000);
    await t.mutation(internal.maintenance.failLostMessageRuns, {});
    expect((await get(t, lost))?.ending).toBe("error");
    expect(await get(t, done)).not.toHaveProperty("ending");
  });
});

describe("the first ending stands", () => {
  const content = (t: TestConvex, messageId: Id<"messages">, fields: object) =>
    t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Built it.", ...fields });
  const stop = (t: TestConvex, messageId: Id<"messages">) =>
    t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" });

  test.each([
    { name: "a Stop after the reply", first: (t: TestConvex, id: Id<"messages">) => content(t, id, {}), late: stop },
    {
      name: "a failure after the reply",
      first: (t: TestConvex, id: Id<"messages">) => content(t, id, {}),
      late: (t: TestConvex, id: Id<"messages">) => content(t, id, { content: "Something went wrong.", outcome: "error", ending: "error" }),
    },
    {
      name: "a reply after the run was given up as lost",
      first: (t: TestConvex) => {
        vi.setSystemTime(START + LOST_RUN_MS + 60_000);
        return t.mutation(internal.maintenance.failLostMessageRuns, {});
      },
      late: (t: TestConvex, id: Id<"messages">) => content(t, id, {}),
    },
  ])("$name changes nothing", async ({ first, late }) => {
    const t = setup();
    const messageId = await seedReply(t);
    vi.setSystemTime(END);
    await first(t, messageId);
    const ended = await get(t, messageId);
    expect(ended?.status).toBe("completed");

    vi.setSystemTime(Date.now() + 1_000);
    await late(t, messageId);
    expect(await get(t, messageId)).toEqual(ended);
    expect(await t.run((ctx) => ctx.db.query("activationEvents").collect())).toHaveLength(1);
  });
});

describe("upsertMessageSteps", () => {
  const finished = { ...write, status: "done" as const, endedAt: END };
  const upsert = (t: TestConvex, messageId: Id<"messages">) =>
    t.mutation(api.system.upsertMessageSteps, { internalKey: INTERNAL_KEY, messageId, steps: [finished] });

  test("records progress on the live row and leaves the message alone", async () => {
    const t = setup();
    const messageId = await seedLive(t);
    const message = await get(t, messageId);
    vi.setSystemTime(END);
    await upsert(t, messageId);
    expect(await liveRows(t)).toMatchObject([
      { messageId, projectId: message!.projectId, steps: [read, finished], heartbeatAt: END },
    ]);
    expect(await get(t, messageId)).toEqual(message);
    expect(message).not.toHaveProperty("steps");
  });

  test("a reply inserted without a live row, as a bot's run is, takes steps and ends with them", async () => {
    const t = setup();
    const messageId = await seedReply(t, { steps: undefined });
    expect(await liveRows(t)).toEqual([]);
    // Having no row yet is not being lost.
    await t.mutation(internal.maintenance.failLostMessageRuns, {});
    expect((await get(t, messageId))?.status).toBe("processing");

    await upsert(t, messageId);
    expect(await liveRows(t)).toMatchObject([{ messageId, steps: [finished] }]);
    await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Done" });
    expect(await get(t, messageId)).toMatchObject({ status: "completed", content: "Done", steps: [finished] });
    expect(await liveRows(t)).toEqual([]);
  });

  test("a long run never reads as stalled from its message alone, for clients from before runLive", async () => {
    const MINUTE = 60_000;
    const t = setup();
    const messageId = await seedReply(t, { steps: undefined });
    // The clock has whole milliseconds; a creation time can have a fraction.
    const start = Math.floor((await get(t, messageId))!._creationTime);
    const steps = Array.from({ length: 12 }, (_, i) => ({ ...read, id: `read-${i}`, startedAt: start + (i + 1) * MINUTE, endedAt: start + (i + 1) * MINUTE }));
    let saved = JSON.stringify(await get(t, messageId));
    let messageWrites = 0;
    for (const step of steps) {
      vi.setSystemTime(step.endedAt);
      await t.mutation(api.system.upsertMessageSteps, { internalKey: INTERNAL_KEY, messageId, steps: [step] });
      const message = (await get(t, messageId))!;
      expect(Date.now() - lastRunActivity(message._creationTime, message.steps ?? [])).toBeLessThan(STALLED_RUN_MS / 2);
      if (JSON.stringify(message) !== saved) messageWrites++;
      saved = JSON.stringify(message);
    }
    // Steps a minute apart: at 4, 8 and 12 minutes, not on each of the 12 steps.
    expect(messageWrites).toBe(3);
    expect((await get(t, messageId))?.steps).toEqual([{ ...turnHeartbeat(start + 4 * MINUTE), endedAt: start + 12 * MINUTE }]);

    await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Done" });
    expect((await get(t, messageId))?.steps).toEqual(steps);
    expect(await liveRows(t)).toEqual([]);
  });

  test("the heartbeat keeps the steps already on a message without a live row", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    const now = START + STALLED_RUN_MS / 3 + 1_000;
    vi.setSystemTime(now);
    await upsert(t, messageId);
    expect((await get(t, messageId))?.steps).toEqual([read, write, turnHeartbeat(now)]);
    expect(await liveRows(t)).toMatchObject([{ steps: [read, finished] }]);
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "completed" });
    expect((await get(t, messageId))?.steps).toEqual([read, finished]);
  });

  test("a run in flight during the deploy keeps the steps already on its message", async () => {
    const t = setup();
    const messageId = await seedReply(t);
    await upsert(t, messageId);
    expect(await liveRows(t)).toMatchObject([{ messageId, steps: [read, finished] }]);
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "completed" });
    expect((await get(t, messageId))?.steps).toEqual([read, finished]);
  });

  test.each(["cancelled", "completed", undefined] as const)("ignores a late write onto a reply with status %s", async (status) => {
    const t = setup();
    const messageId = await seedReply(t, { status });
    expect(await upsert(t, messageId)).toBeNull();
    expect((await get(t, messageId))?.steps).toEqual([read, write]);
    expect(await liveRows(t)).toEqual([]);
  });

  test("ignores a write that arrives after the live run ended", async () => {
    const t = setup();
    const messageId = await seedLive(t);
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" });
    const ended = await get(t, messageId);
    await upsert(t, messageId);
    expect(await get(t, messageId)).toEqual(ended);
    expect(await liveRows(t)).toEqual([]);
  });
});
