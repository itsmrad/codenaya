// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LOST_RUN_MS } from "../src/features/conversations/agent-steps";
import { MAX_ANSWER_LENGTH, MAX_QUESTION_LENGTH } from "../src/features/conversations/run-questions";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const START = new Date("2026-10-07T12:00:00Z").getTime();
const MINUTE = 60_000;
const WAIT = 15 * MINUTE;

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const QUESTION = {
  question: "Which database?",
  detail: "The app saves orders.",
  options: [{ id: "sql", label: "Postgres" }, { id: "kv", label: "A key-value store" }],
  allowText: true,
};

/** A run of Alice's that is going. */
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "Shop", ownerId: "user_alice", updatedAt: START });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: START });
    const messageId = await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing",
    });
    return { projectId, conversationId, messageId };
  });
  const alice = t.withIdentity({ subject: "user_alice" });
  const ref = (invocationId = "one") => ({ internalKey, messageId: ids.messageId, invocationId });
  const pending = () => alice.query(api.runQuestions.listOwnPending, {});
  return {
    t,
    alice,
    bob: t.withIdentity({ subject: "user_bob" }),
    ...ids,
    ref,
    pending,
    /** Asks, and returns the id the owner's list has for it. */
    ask: async (invocationId?: string, fields: Partial<typeof QUESTION> = {}) => {
      await t.mutation(api.runQuestions.create, {
        ...ref(invocationId), ...QUESTION, ...fields, expiresAt: Date.now() + WAIT,
      });
      return (await pending()).at(-1)!._id;
    },
    answer: (id: Id<"runQuestions">, given: { optionId?: string; text?: string } = { optionId: "sql" }) =>
      alice.mutation(api.runQuestions.answer, { id, ...given }),
    get: (invocationId?: string) => t.query(api.runQuestions.get, ref(invocationId)),
    expire: (invocationId?: string) => t.mutation(api.runQuestions.expire, ref(invocationId)),
    stop: () => t.mutation(api.system.updateMessageStatus, { internalKey, messageId: ids.messageId, status: "cancelled" }),
    rows: () => t.run((ctx) => ctx.db.query("runQuestions").collect()),
  };
}

describe("asking", () => {
  test("shows the owner the question, once for a repeated step", async () => {
    const s = await setup();
    const id = await s.ask();
    expect(await s.ask()).toBe(id);

    expect(await s.pending()).toEqual([{
      _id: id, projectId: s.projectId, projectName: "Shop", conversationId: s.conversationId, messageId: s.messageId,
      ...QUESTION, expiresAt: START + WAIT,
    }]);
    expect(await s.get()).toEqual({ status: "pending", expiresAt: START + WAIT });
  });

  test("an ended run asks nothing", async () => {
    const s = await setup();
    await s.stop();
    await expect(s.t.mutation(api.runQuestions.create, { ...s.ref(), ...QUESTION, expiresAt: START + WAIT }))
      .rejects.toMatchObject({ data: { code: "CONFLICT" } });
    expect(await s.rows()).toEqual([]);
  });

  test.each([
    ["no words", { question: " " }],
    ["a long question", { question: "q".repeat(MAX_QUESTION_LENGTH + 1) }],
    ["no way to answer", { options: [], allowText: false }],
    ["two options with one id", { options: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }],
    ["an option without words", { options: [{ id: "a", label: "" }] }],
  ])("refuses %s", async (_, fields) => {
    const s = await setup();
    await expect(s.ask("one", fields)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
  });

  test("only the server asks, reads and expires", async () => {
    const s = await setup();
    await s.ask();
    const wrong = { ...s.ref(), internalKey: "guess" };
    const refused = { data: { code: "UNAUTHENTICATED" } };
    await expect(s.alice.mutation(api.runQuestions.create, { ...wrong, ...QUESTION, expiresAt: START + WAIT })).rejects.toMatchObject(refused);
    await expect(s.alice.query(api.runQuestions.get, wrong)).rejects.toMatchObject(refused);
    await expect(s.alice.mutation(api.runQuestions.expire, wrong)).rejects.toMatchObject(refused);
  });
});

describe("answering", () => {
  test.each([
    ["an option", { optionId: "kv" }, { optionId: "kv" }],
    ["own words", { text: "  SQLite, please " }, { text: "SQLite, please" }],
  ])("the run gets %s, and the question leaves the list", async (_, given, answer) => {
    const s = await setup();
    const id = await s.ask();
    await expect(s.answer(id, given)).resolves.toBe("recorded");

    expect(await s.get()).toMatchObject({ status: "answered" });
    expect(await s.expire()).toEqual({ answer });
    expect(await s.pending()).toEqual([]);
  });

  test("another user is refused and sees nothing", async () => {
    const s = await setup();
    const id = await s.ask();
    await expect(s.bob.query(api.runQuestions.listOwnPending, {})).resolves.toEqual([]);
    await expect(s.bob.mutation(api.runQuestions.answer, { id, optionId: "sql" })).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(s.t.mutation(api.runQuestions.answer, { id, optionId: "sql" })).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(s.t.query(api.runQuestions.listOwnPending, {})).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    expect(await s.get()).toMatchObject({ status: "pending" });
  });

  test.each([
    ["an option that was not offered", { optionId: "mongo" }],
    ["nothing", {}],
    ["empty words", { text: "  " }],
    ["both at once", { optionId: "sql", text: "SQL" }],
    ["very long words", { text: "a".repeat(MAX_ANSWER_LENGTH + 1) }],
    ["a credential", { text: `Use sk_live_${"a1".repeat(12)}` }],
  ])("refuses %s, and still waits", async (_, given) => {
    const s = await setup();
    const id = await s.ask();
    await expect(s.answer(id, given)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await s.get()).toMatchObject({ status: "pending" });
  });

  test("own words only where the question allows them", async () => {
    const s = await setup();
    const id = await s.ask("one", { allowText: false });
    await expect(s.answer(id, { text: "yes" })).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
  });

  test("the first answer stands", async () => {
    const s = await setup();
    const id = await s.ask();
    await s.answer(id, { optionId: "sql" });
    await expect(s.answer(id, { optionId: "kv" })).resolves.toBe("answered");
    expect(await s.expire()).toEqual({ answer: { optionId: "sql" } });
  });

  test("at the deadline an answer is late, just before it counts", async () => {
    const s = await setup();
    const early = await s.ask("early");
    const late = await s.ask("late");
    vi.setSystemTime(START + WAIT - 1);
    await expect(s.answer(early)).resolves.toBe("recorded");
    vi.setSystemTime(START + WAIT);
    await expect(s.answer(late)).resolves.toBe("expired");
    expect(await s.expire("early")).toEqual({ answer: { optionId: "sql" } });
    expect(await s.expire("late")).toEqual({});
  });

  test("once the run stopped waiting, an answer is told so", async () => {
    const s = await setup();
    const id = await s.ask();
    expect(await s.expire()).toEqual({});
    await expect(s.answer(id)).resolves.toBe("expired");
    expect(await s.expire()).toEqual({});
  });
});

describe("the end of the run", () => {
  test("Stop before the answer: the question goes, and the answer is late", async () => {
    const s = await setup();
    const id = await s.ask();
    await s.stop();

    expect(await s.pending()).toEqual([]);
    expect(await s.rows()).toEqual([]);
    await expect(s.answer(id)).resolves.toBe("expired");
    expect(await s.get()).toBeNull();
    expect(await s.expire()).toBeNull();
  });

  test("Stop after the answer: nothing is left either", async () => {
    const s = await setup();
    await s.answer(await s.ask());
    await s.stop();
    expect(await s.rows()).toEqual([]);
  });

  test.each(["done", "error"] as const)("a helper's question goes when its task is %s; another helper's stays", async (status) => {
    const s = await setup();
    const task = (taskId: string) => s.t.run((ctx) => ctx.db.insert("agentTasks", {
      taskId, role: "worker", title: "Pages", brief: "Build", ownedPaths: ["src/pages"], modelId: "m", model: "M",
      messageId: s.messageId, projectId: s.projectId, status: "running", steps: [], updatedAt: START,
    }));
    const [one, two] = [await task("one"), await task("two")];
    const askFor = (agentTaskId: Id<"agentTasks">) => s.t.mutation(api.runQuestions.create, {
      ...s.ref(agentTaskId), agentTaskId, ...QUESTION, expiresAt: START + WAIT,
    });
    await askFor(one);
    const id = (await s.pending())[0]._id;
    await askFor(two);
    expect((await s.pending()).map(({ agentTaskId }) => agentTaskId), "who asks").toEqual([one, two]);

    await s.t.run((ctx) => ctx.db.patch("agentTasks", one, { status }));
    expect(await s.pending()).toHaveLength(1);
    expect(await s.get(one)).toMatchObject({ status: "expired" });
    expect(await s.get(two)).toMatchObject({ status: "pending" });
    await expect(s.answer(id)).resolves.toBe("expired");
  });

  test("another run's question stays", async () => {
    const s = await setup();
    await s.ask();
    const messageId = await s.t.run((ctx) => ctx.db.insert("messages", {
      conversationId: s.conversationId, projectId: s.projectId, role: "assistant", content: "", status: "processing",
    }));
    await s.t.mutation(api.runQuestions.create, { ...s.ref(), messageId, ...QUESTION, expiresAt: START + WAIT });
    await s.stop();
    expect(await s.pending()).toMatchObject([{ messageId }]);
  });

  test("a run that waits twice in a row is not taken for lost, and one that is lost takes its question along", async () => {
    const s = await setup();
    const sweep = () => s.t.mutation(internal.maintenance.failLostMessageRuns, {});
    const first = await s.ask("one");
    vi.setSystemTime(START + WAIT - MINUTE);
    await s.answer(first);
    vi.setSystemTime(START + WAIT);
    await s.ask("two");
    vi.setSystemTime(START + 2 * WAIT - MINUTE);
    expect(await sweep()).toEqual({ scanned: 1, failed: 0 });

    vi.setSystemTime(START + WAIT + LOST_RUN_MS);
    expect(await sweep()).toEqual({ scanned: 1, failed: 1 });
    expect(await s.rows()).toEqual([]);
  });

  test("the answer alone also shows that the run is alive", async () => {
    const s = await setup();
    const id = await s.ask();
    vi.setSystemTime(START + WAIT - MINUTE);
    await s.answer(id);
    vi.setSystemTime(START + LOST_RUN_MS + MINUTE);
    expect(await s.t.mutation(internal.maintenance.failLostMessageRuns, {})).toEqual({ scanned: 1, failed: 0 });
  });
});

describe("asking for an environment variable", () => {
  const REQUEST = {
    question: "The app needs a value for MAPS_KEY",
    options: [{ id: "saved", label: "I've added it" }, { id: "skip", label: "Not now" }],
    allowText: undefined,
    envVarName: "MAPS_KEY",
  };
  const request = async (fields: object = {}) => {
    const s = await setup();
    const id = await s.ask("one", { ...REQUEST, ...fields } as never);
    const save = (projectId = s.projectId) => s.t.run((ctx) => ctx.db.insert("projectEnvVars", {
      projectId, ownerId: "user_alice", key: "MAPS_KEY", visibility: "secret", maskedPreview: "••••", source: "manual", updatedAt: START,
    }));
    return { ...s, id, save };
  };

  test("lists the name, and takes \"saved\" only once this project has it", async () => {
    const s = await request();
    expect((await s.pending())[0]).toMatchObject({ envVarName: "MAPS_KEY" });

    const elsewhere = await s.t.run((ctx) => ctx.db.insert("projects", { name: "Other", ownerId: "user_alice", updatedAt: START }));
    await s.save(elsewhere);
    await expect(s.answer(s.id, { optionId: "saved" })).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect((await s.get())?.status).toBe("pending");

    await s.save();
    expect(await s.answer(s.id, { optionId: "saved" })).toBe("recorded");
    expect(await s.expire()).toEqual({ answer: { optionId: "saved" } });
  });

  test("can be skipped", async () => {
    const s = await request();
    expect(await s.answer(s.id, { optionId: "skip" })).toBe("recorded");
  });

  test("never takes a value, or an answer from another user", async () => {
    const s = await request();
    await s.save();
    await expect(s.answer(s.id, { text: "my key" })).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    await expect(s.bob.mutation(api.runQuestions.answer, { id: s.id, optionId: "saved" }))
      .rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    expect(JSON.stringify(await s.rows())).not.toContain("my key");
  });

  test.each([["a box for words", { allowText: true }], ["a name no variable can have", { envVarName: "MY KEY" }]])(
    "refuses %s", async (_, fields) => {
      await expect(request(fields)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    },
  );
});
