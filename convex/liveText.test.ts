// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LOST_RUN_MS, STALLED_RUN_MS, lastRunActivity, turnHeartbeat } from "../src/features/conversations/agent-steps";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { MAX_LIVE_TEXT } from "./liveText";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const key = { internalKey: INTERNAL_KEY };
const START = 1_000;

const setup = async (status: Doc<"messages">["status"] = "processing") => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "user_alice", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", status });
    return { projectId, conversationId, messageId };
  });
  const { messageId, projectId } = ids;
  return {
    t,
    ...ids,
    alice: t.withIdentity({ subject: "user_alice" }),
    bob: t.withIdentity({ subject: "user_bob" }),
    write: (text: string, fields: { turn?: number; attempt?: number; start?: number } = {}) =>
      t.mutation(internal.liveText.write, { messageId, turn: 1, attempt: 0, start: 0, text, ...fields }),
    rows: () => t.run((ctx) => ctx.db.query("runText").collect()),
    message: () => t.run((ctx) => ctx.db.get("messages", messageId)),
    live: () => t.withIdentity({ subject: "user_alice" }).query(api.liveText.get, { projectId, messageId }),
    beat: (turn = 1, attempt = 0) => t.mutation(internal.liveText.heartbeat, { messageId, turn, attempt }),
    end: (content: string, fields: object = {}) =>
      t.mutation(api.system.updateMessageContent, { ...key, messageId, content, ...fields }),
    stop: () => t.mutation(api.system.updateMessageStatus, { ...key, messageId, status: "cancelled" }),
    record: (steps: NonNullable<Doc<"messages">["steps"]>, endedTurn?: number) =>
      t.mutation(api.system.upsertMessageSteps, { ...key, messageId, steps, endedTurn }),
  };
};

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("writing the live text", () => {
  test("the text grows within an attempt, in one row", async () => {
    const { projectId, messageId, write, rows } = await setup();
    expect(await write("One.")).toBe("continue");
    vi.setSystemTime(START + 400);
    expect(await write("One. Two.")).toBe("continue");
    expect(await rows()).toMatchObject([
      { messageId, projectId, turn: 1, attempt: 0, start: 0, text: "One. Two.", updatedAt: START + 400 },
    ]);
  });

  test("a call that reaches no further is a no-op, and the caller goes on", async () => {
    const { write, rows } = await setup();
    await write("One. Two.");
    const before = await rows();
    vi.setSystemTime(START + 400);
    expect(await write("One.")).toBe("continue");
    expect(await write("One. Two.")).toBe("continue");
    // The same end with its front dropped is not growth either.
    expect(await write("Two.", { start: 5 })).toBe("continue");
    expect(await rows()).toEqual(before);
  });

  test("text whose front was dropped grows by where it ends", async () => {
    const { write, rows } = await setup();
    await write("One. Two.");
    expect(await write("Two. Three.", { start: 5 })).toBe("continue");
    expect(await rows()).toMatchObject([{ start: 5, text: "Two. Three." }]);
    // A full window moves on without getting longer.
    expect(await write("Three. Four", { start: 10 })).toBe("continue");
    expect(await rows()).toMatchObject([{ start: 10, text: "Three. Four" }]);
  });

  test.each([
    { name: "attempt", next: { turn: 1, attempt: 1 } },
    { name: "turn", next: { turn: 2, attempt: 0 } },
  ])("a newer $name replaces the text, also when shorter or empty", async ({ next }) => {
    const { write, rows } = await setup();
    await write("A long first answer.", { attempt: 0 });
    expect(await write("", next)).toBe("continue");
    expect(await rows()).toMatchObject([{ ...next, text: "" }]);
    await write("Hi", next);
    expect(await rows()).toMatchObject([{ ...next, text: "Hi" }]);
  });

  test("an older attempt or turn writes nothing and is told to stop", async () => {
    const { write, rows } = await setup();
    await write("Current", { turn: 2, attempt: 1 });
    const before = await rows();
    expect(await write("A much longer late text", { turn: 2, attempt: 0 })).toBe("stop");
    expect(await write("A much longer late text", { turn: 1, attempt: 5 })).toBe("stop");
    expect(await rows()).toEqual(before);
  });

  test.each(["completed", "cancelled"] as const)("a reply with status %s takes no text", async (status) => {
    const { write, rows } = await setup(status);
    expect(await write("Late")).toBe("stop");
    expect(await rows()).toEqual([]);
  });

  test("a deleted reply takes no text", async () => {
    const { t, messageId, write, rows } = await setup();
    await t.run((ctx) => ctx.db.delete("messages", messageId));
    expect(await write("Late")).toBe("stop");
    expect(await rows()).toEqual([]);
  });

  test("text over the cap is refused", async () => {
    const { write, rows } = await setup();
    await write("x".repeat(MAX_LIVE_TEXT));
    await expect(write("y".repeat(MAX_LIVE_TEXT + 1))).rejects.toThrow("Live text is too long");
    expect(await rows()).toMatchObject([{ text: "x".repeat(MAX_LIVE_TEXT) }]);
  });
});

describe("reading the live text", () => {
  test("the owner gets it while the reply runs", async () => {
    const { messageId, write, live, end } = await setup();
    expect(await live()).toBeNull();
    await write("Two.", { turn: 3, attempt: 1, start: 5 });
    expect(await live()).toEqual({ messageId, turn: 3, attempt: 1, start: 5, text: "Two." });
    await end("One. Two.");
    expect(await live()).toBeNull();
  });

  test("each of two running replies has its own, and only in its own project", async () => {
    const { t, alice, conversationId, projectId, messageId, write } = await setup();
    const [other, foreign] = await t.run(async (ctx) => {
      const reply = { conversationId, role: "assistant" as const, content: "", status: "processing" as const };
      const bobs = await ctx.db.insert("projects", { name: "Bob's", ownerId: "user_bob", updatedAt: 1 });
      return [
        await ctx.db.insert("messages", { ...reply, projectId }),
        await ctx.db.insert("messages", { ...reply, projectId: bobs }),
      ];
    });
    const get = (id: typeof messageId) => alice.query(api.liveText.get, { projectId, messageId: id });
    await write("First");
    expect(await get(other)).toBeNull();
    for (const id of [other, foreign]) {
      await t.mutation(internal.liveText.write, { messageId: id, turn: 1, attempt: 0, start: 0, text: "Second" });
    }
    expect(await get(messageId)).toMatchObject({ messageId, text: "First" });
    expect(await get(other)).toMatchObject({ messageId: other, text: "Second" });
    expect(await get(foreign)).toBeNull();
  });

  test("another user and a signed-out one are refused, with and without text", async () => {
    const { t, bob, projectId, messageId, write } = await setup();
    for (const text of [undefined, "Private"]) {
      if (text) await write(text);
      await expect(bob.query(api.liveText.get, { projectId, messageId })).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
      await expect(t.query(api.liveText.get, { projectId, messageId })).rejects.toThrow();
    }
  });

  test("text and steps don't change each other's queries, nor the thread", async () => {
    const { alice, projectId, conversationId, write, record, live } = await setup();
    const others = async () => [
      await alice.query(api.conversations.getActiveRun, { projectId }),
      await alice.query(api.conversations.getRunState, { projectId }),
      await alice.query(api.conversations.getMessages, { conversationId }),
    ];
    const before = await others();
    await write("One.");
    await write("One. Two.");
    expect(await others()).toEqual(before);

    const text = await live();
    await record([{ id: "read", kind: "tool", tool: "readFiles", status: "running", startedAt: START }]);
    expect(await live()).toEqual(text);
  });
});

describe("clear", () => {
  const clear = (s: Awaited<ReturnType<typeof setup>>, turn: number, attempt: number, internalKey = INTERNAL_KEY) =>
    s.t.mutation(api.liveText.clear, { internalKey, messageId: s.messageId, turn, attempt });

  test("drops the text of the attempt before, whose relay then stops", async () => {
    const s = await setup();
    await s.write("I will start", { turn: 0, attempt: 0 });
    await clear(s, 0, 1);
    expect(await s.live()).toMatchObject({ turn: 0, attempt: 1, start: 0, text: "" });
    expect(await s.write("I will start with", { turn: 0, attempt: 0 })).toBe("stop");
  });

  test("leaves a newer turn and an ended reply alone, and answers only the internal key", async () => {
    const s = await setup();
    await s.write("Next, the page.", { turn: 1 });
    await clear(s, 0, 3);
    expect(await s.live()).toMatchObject({ turn: 1, text: "Next, the page." });
    await expect(clear(s, 2, 0, "other")).rejects.toThrow("Invalid internal key");
    await s.stop();
    await clear(s, 1, 1);
    expect(await s.rows()).toEqual([]);
  });
});

describe("the ending", () => {
  const read = { id: "read", kind: "tool" as const, tool: "readFiles", status: "done" as const, startedAt: START, endedAt: START };
  const partial = (text: string, turn = 1) => ({ id: `partial-${turn}`, kind: "thinking", words: true, text, status: "done" });
  const at = (ms: number) => vi.setSystemTime(START + ms);

  test.each([
    { name: "a Stop", end: (s: Awaited<ReturnType<typeof setup>>) => s.stop(), content: "" },
    { name: "a failure", end: (s: Awaited<ReturnType<typeof setup>>) => s.end("Something went wrong.", { outcome: "error" }), content: "Something went wrong." },
    {
      name: "the lost-run sweep",
      end: async (s: Awaited<ReturnType<typeof setup>>) => {
        at(LOST_RUN_MS + 60_000);
        await s.t.mutation(internal.maintenance.failLostMessageRuns, {});
      },
      content: "The agent stopped responding",
    },
  ])("$name keeps the partial text once, as a step and not as content", async ({ end, content }) => {
    const s = await setup();
    await s.record([read]);
    at(400);
    await s.write("I will start with");
    await end(s);

    const ended = await s.message();
    expect(ended?.steps).toMatchObject([read, partial("I will start with")]);
    expect(ended?.steps).toHaveLength(2);
    expect(ended?.content).toContain(content);
    expect(ended?.content).not.toContain("I will start with");
    expect(await s.rows()).toEqual([]);

    // The relay may still be sending, and a second ending may come.
    expect(await s.write("I will start with the page")).toBe("stop");
    await s.stop();
    expect(await s.message()).toEqual(ended);
    expect(await s.rows()).toEqual([]);
  });

  test("a finished reply drops the text: the content stands on its own", async () => {
    const s = await setup();
    await s.write("Built the");
    await s.end("Done.");
    expect(await s.message()).toMatchObject({ status: "completed", content: "Done." });
    expect(await s.message()).not.toHaveProperty("steps");
    expect(await s.rows()).toEqual([]);
  });

  test.each([
    { name: "an unverified build", fields: { outcome: "error" } },
    { name: "a stuck run", fields: { stuck: { reason: "repeated-write" } } },
  ])("$name whose reply holds the text doesn't show it twice", async ({ fields }) => {
    const s = await setup();
    await s.write("the page.\n\nIt has a form.", { start: 6 });
    await s.end("Built the page.\n\n<think>It has a form.\n\nThe build was not checked.", fields);
    expect(await s.message()).not.toHaveProperty("steps");
    expect(await s.rows()).toEqual([]);
  });

  test("a very long plain reply that holds the text doesn't show it twice", async () => {
    const s = await setup();
    await s.write("It has a form.");
    await s.end(`${"Built the page. ".repeat(2_500)}It has a form.`, { outcome: "error" });
    expect(await s.message()).not.toHaveProperty("steps");
  });

  test("text next to markup in a very long reply is not worth the time to clean", async () => {
    const s = await setup();
    await s.write("It has a form.");
    vi.useRealTimers();
    const startedAt = Date.now();
    await s.end("<think ".repeat(20_000), { outcome: "error" });
    expect(Date.now() - startedAt).toBeLessThan(500);
    expect((await s.message())?.steps).toMatchObject([partial("It has a form.")]);
  });

  /** What a run records once a turn with tool calls is over. Some providers use the same call ids in every turn. */
  const recorded = (text: string, startedAt: number, id = "call_0") => [
    { id: `thinking-${id}`, kind: "thinking" as const, text, status: "done" as const, startedAt },
    { ...read, id, startedAt, endedAt: undefined, status: "running" as const },
  ];

  test.each([
    { name: "on time", clock: 0 },
    { name: "ahead", clock: 60 * 60_000 },
    { name: "behind", clock: -60 * 60_000 },
  ])("with the job's clock $name, a recorded turn isn't kept again and the next one is", async ({ clock }) => {
    const s = await setup();
    for (const turn of [1, 2]) {
      await s.write("Next, the page.", { turn });
      at(turn * 1_000);
      await s.record(recorded("Next, the page.", START + turn * 1_000 + clock), turn);
      expect(await s.live()).toMatchObject({ start: 0, text: "" });
    }
    const stopped = await setup();
    await stopped.record(recorded("Next, the page.", START + clock), 1);
    await stopped.write("Next, the", { turn: 2 });
    await stopped.stop();
    expect((await stopped.message())?.steps?.at(-1)).toMatchObject(partial("Next, the", 2));

    await s.stop();
    expect((await s.message())?.steps?.map(({ id }) => id)).toEqual(["thinking-call_0", "call_0"]);
  });

  test.each([
    { name: "first", before: [] },
    { name: "last", before: ["I will"] },
  ])("a turn's $name write that lands after its record is refused", async ({ before }) => {
    const s = await setup();
    for (const text of before) await s.write(text);
    await s.record(recorded("I will read the page.", START), 1);
    for (const attempt of [0, 1]) expect(await s.write("I will read the page.", { attempt })).toBe("stop");
    await s.stop();
    expect((await s.message())?.steps?.map(({ id }) => id)).toEqual(["thinking-call_0", "call_0"]);
  });

  test("a repeated or late record of a turn leaves the next turn's text alone", async () => {
    const s = await setup();
    await s.write("Next, the page.");
    const steps = recorded("Next, the page.", START);
    await s.record(steps, 1);
    await s.record(steps, 1);
    await s.write("Next, the", { turn: 2 });
    await s.record(steps, 1);
    // Neither a repair's own steps nor reasoning record the turn's text.
    await s.record([
      { id: "thinking-final-2", kind: "thinking", text: "Hm", status: "done", startedAt: START },
      { id: "repair-1:check", kind: "tool", tool: "checkBuild", status: "done", startedAt: START },
    ]);
    expect(await s.live()).toMatchObject({ turn: 2, attempt: 0, text: "Next, the" });
    await s.stop();
    expect((await s.message())?.steps?.at(-1)).toMatchObject(partial("Next, the", 2));
  });

  test("keeps all of the text that was on screen, also at its longest beside a full trail", async () => {
    const s = await setup();
    // Three bytes a character, the most there is.
    await s.record(Array.from({ length: 140 }, (_, i) => ({ id: `t-${i}`, kind: "thinking" as const, text: "語".repeat(2_000), status: "done" as const, startedAt: START })));
    const text = "語".repeat(MAX_LIVE_TEXT);
    await s.write(text);
    await s.stop();
    const message = await s.message();
    expect(message?.steps?.at(-1)?.text).toBe(text);
    expect(new TextEncoder().encode(JSON.stringify(message)).length).toBeLessThan(1_000_000);
  });

  test("says that the kept text is only the end of a longer one", async () => {
    const s = await setup();
    await s.write("the end", { start: 90 });
    await s.stop();
    expect((await s.message())?.steps).toMatchObject([partial("…the end")]);
  });

  test("a full step trail stays within its limit", async () => {
    const s = await setup();
    await s.record(Array.from({ length: 140 }, (_, i) => ({ ...read, id: `read-${i}` })));
    at(400);
    await s.write("Then");
    await s.stop();
    const steps = (await s.message())?.steps;
    expect(steps).toHaveLength(140);
    expect(steps?.at(-1)).toMatchObject(partial("Then"));
  });

  test("empty text adds no step", async () => {
    const s = await setup();
    await s.write("");
    await s.stop();
    expect(await s.message()).not.toHaveProperty("steps");
    expect(await s.rows()).toEqual([]);
  });
});

describe("the heartbeat", () => {
  test("keeps a turn that sends no text from reading as stalled or lost, also for old clients", async () => {
    const s = await setup();
    const start = Math.floor((await s.message())!._creationTime);
    for (let now = start; now < start + LOST_RUN_MS + 60_000; now += 3 * 60_000) {
      vi.setSystemTime(now);
      expect(await s.beat()).toBe("continue");
      await s.t.mutation(internal.maintenance.failLostMessageRuns, {});
      const message = (await s.message())!;
      expect(message.status).toBe("processing");
      expect(now - lastRunActivity(message._creationTime, message.steps ?? [])).toBeLessThan(STALLED_RUN_MS);
      expect(await s.t.run((ctx) => ctx.db.query("runLive").collect())).toMatchObject([
        { heartbeatAt: now, steps: [{ ...turnHeartbeat(start), endedAt: now }] },
      ]);
    }
  });

  test("stops, and records nothing, once the reply ended or a newer attempt or turn began", async () => {
    const s = await setup();
    await s.write("", { turn: 2, attempt: 1 });
    expect(await s.beat(1, 1)).toBe("stop");
    expect(await s.beat(2, 0)).toBe("stop");
    expect(await s.t.run((ctx) => ctx.db.query("runLive").collect())).toEqual([]);
    expect(await s.beat(2, 1)).toBe("continue");
    await s.stop();
    const ended = await s.message();
    expect(await s.beat(2, 1)).toBe("stop");
    expect(await s.message()).toEqual(ended);
  });
});
