// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LOST_RUN_MS } from "../src/features/conversations/agent-steps";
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
    live: () => t.withIdentity({ subject: "user_alice" }).query(api.liveText.get, { projectId }),
    end: (content: string, fields: object = {}) =>
      t.mutation(api.system.updateMessageContent, { ...key, messageId, content, ...fields }),
    stop: () => t.mutation(api.system.updateMessageStatus, { ...key, messageId, status: "cancelled" }),
    record: (steps: NonNullable<Doc<"messages">["steps"]>) =>
      t.mutation(api.system.upsertMessageSteps, { ...key, messageId, steps }),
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

  test("another user and a signed-out one are refused, with and without text", async () => {
    const { t, bob, projectId, write } = await setup();
    for (const text of [undefined, "Private"]) {
      if (text) await write(text);
      await expect(bob.query(api.liveText.get, { projectId })).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
      await expect(t.query(api.liveText.get, { projectId })).rejects.toThrow();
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

describe("the ending", () => {
  const read = { id: "read", kind: "tool" as const, tool: "readFiles", status: "done" as const, startedAt: START, endedAt: START };
  const partial = (text: string, turn = 1) => ({ id: `partial-${turn}`, kind: "thinking", text, status: "done" });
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

  test("a turn already recorded with its tool calls isn't kept again", async () => {
    const s = await setup();
    await s.write("I will read the page.");
    at(2_000);
    const call = { ...read, status: "running" as const, startedAt: START + 2_000, endedAt: undefined };
    await s.record([{ id: "thinking-read", kind: "thinking", text: "I will read the page.", status: "done", startedAt: START + 2_000 }, call]);
    at(3_000);
    await s.stop();
    expect((await s.message())?.steps?.map(({ id }) => id)).toEqual(["thinking-read", "read"]);
  });

  test("the next turn's text is kept, also when an earlier turn began the same way", async () => {
    const s = await setup();
    await s.write("Next, the page.");
    at(2_000);
    await s.record([
      { id: "thinking-read", kind: "thinking", text: "Next, the page.", status: "done", startedAt: START + 2_000 },
      { ...read, startedAt: START + 2_000, endedAt: START + 3_000 },
    ]);
    at(4_000);
    await s.write("Next, the", { turn: 2 });
    // Neither a repair's own steps nor reasoning record the turn's text.
    await s.record([
      { id: "thinking-final-2", kind: "thinking", text: "Hm", status: "done", startedAt: START + 5_000 },
      { id: "repair-1:check", kind: "tool", tool: "checkBuild", status: "done", startedAt: START + 5_000 },
    ]);
    await s.stop();
    expect((await s.message())?.steps?.at(-1)).toMatchObject(partial("Next, the", 2));
  });

  test("the kept text is cut like other thinking rows, and never inside an emoji", async () => {
    const s = await setup();
    await s.write("x".repeat(1_999) + "🙂 and more");
    await s.stop();
    expect((await s.message())?.steps?.[0].text).toBe("x".repeat(1_999));
  });

  test("a full step trail stays within its limit", async () => {
    const s = await setup();
    await s.record(Array.from({ length: 100 }, (_, i) => ({ ...read, id: `read-${i}` })));
    at(400);
    await s.write("Then");
    await s.stop();
    const steps = (await s.message())?.steps;
    expect(steps).toHaveLength(100);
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
