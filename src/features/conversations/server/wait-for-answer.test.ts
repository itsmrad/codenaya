import { getFunctionName, type FunctionReference } from "convex/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ANSWER_TIMEOUT_MS, createWaitForAnswer, type RunQuestion } from "./wait-for-answer";

type Row = { status: "pending" | "answered" | "expired"; expiresAt: number; answer?: { optionId?: string; text?: string } };

/** The questions as `convex/runQuestions.ts` keeps them, by invocation id. */
const rows = vi.hoisted(() => new Map<string, unknown>()) as Map<string, Row>;
const backend = vi.hoisted(() => ({ down: new Set<string>(), calls: [] as string[], asked: [] as Record<string, unknown>[] }));

vi.mock("@/lib/convex-client", () => {
  const call = async (reference: FunctionReference<"query" | "mutation">, args: { invocationId: string } & Record<string, unknown>) => {
    const name = getFunctionName(reference);
    backend.calls.push(name);
    if (backend.down.has(name)) throw new Error("backend is down");
    const row = rows.get(args.invocationId);
    if (name === "runQuestions:create") {
      backend.asked.push(args);
      if (!row) rows.set(args.invocationId, { status: "pending", expiresAt: args.expiresAt as number });
      return null;
    }
    if (!row) return null;
    if (name === "runQuestions:get") return { status: row.status, expiresAt: row.expiresAt };
    if (row.status === "pending") row.status = "expired";
    return row.answer ? { answer: row.answer } : {};
  };
  return { convex: { query: call, mutation: call } };
});

const START = 1_000_000;
const QUESTION: RunQuestion = {
  question: "Delete these 3 files?",
  detail: "a.ts\nb.ts\nc.ts",
  options: [{ id: "yes", label: "Delete them" }, { id: "no", label: "Keep them" }],
};

/** A workflow engine: what a step returned, or how it failed for good, is the same on every replay. */
function engine() {
  const memo = new Map<string, { value: unknown } | { error: unknown }>();
  let clock = START;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  const state = {
    ids: () => [...memo.keys()],
    /** Runs before each sleep that really happens. */
    onSleep: () => {},
    slept: 0,
    step: {
      run: async (id: string, fn: () => Promise<unknown>) => {
        if (!memo.has(id)) memo.set(id, await fn().then((value) => ({ value }), (error: unknown) => ({ error })));
        const result = memo.get(id)!;
        if ("error" in result) throw result.error;
        return result.value;
      },
      sleep: async (id: string, ms: number) => {
        if (memo.has(id)) return;
        memo.set(id, { value: null });
        state.slept += ms;
        state.onSleep();
        clock += ms;
      },
    },
  };
  return state;
}

/** One execution of the function body. */
const body = () => createWaitForAnswer({ internalKey: "key", messageId: "m1" as Id<"messages"> });
const onlyRow = () => [...rows.values()][0];
const answerWith = (answer: Row["answer"], row = onlyRow()) => Object.assign(row, { status: "answered", answer });

beforeEach(() => {
  rows.clear();
  backend.down.clear();
  backend.calls.length = 0;
  backend.asked.length = 0;
  vi.restoreAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("waitForAnswer", () => {
  test("returns the option the user chose, and what they typed", async () => {
    const run = engine();
    run.onSleep = () => answerWith({ optionId: "no" });
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "answered", optionId: "no" });
    expect(backend.asked[0]).toMatchObject({ ...QUESTION, messageId: "m1", expiresAt: START + ANSWER_TIMEOUT_MS });

    rows.clear();
    run.onSleep = () => answerWith({ text: "Only a.ts" });
    await expect(body()(run.step, { ...QUESTION, allowText: true })).resolves.toMatchObject({ state: "answered", text: "Only a.ts" });
  });

  test("a replay after the run ended keeps the answer, though its row is gone", async () => {
    const run = engine();
    run.onSleep = () => answerWith({ optionId: "yes" });
    const { skippedSleeps, ...first } = await body()(run.step, QUESTION);
    expect(skippedSleeps).toBe(0);
    const steps = run.ids();
    rows.clear();

    await expect(body()(run.step, QUESTION)).resolves.toEqual({ ...first, skippedSleeps: 1 });
    expect(run.ids()).toEqual(steps);
  });

  test("a replay keeps an outcome that was no answer, whatever the row says later", async () => {
    const run = engine();
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "expired" });
    expect(run.slept).toBeGreaterThanOrEqual(ANSWER_TIMEOUT_MS);

    answerWith({ optionId: "yes" });
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "expired" });
  });

  test("an answer that lands at the deadline, after the last look, counts", async () => {
    const run = engine();
    const { run: runStep } = run.step;
    // The wait has given up here; the row is still open.
    run.step.run = (id, fn) => {
      if (id.endsWith(":approval:polls")) answerWith({ optionId: "yes" });
      return runStep(id, fn);
    };
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "answered", optionId: "yes" });
  });

  test("Stop before the answer: the question is gone, and that is not a no", async () => {
    const run = engine();
    run.onSleep = () => rows.clear();
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "unavailable" });
  });

  test("two waits in a row, also for the same question, have their own rows and steps", async () => {
    const run = engine();
    const both = async () => {
      const ask = body();
      return [await ask(run.step, QUESTION), await ask(run.step, QUESTION)];
    };
    run.onSleep = () => answerWith({ optionId: rows.size === 1 ? "yes" : "no" }, [...rows.values()].at(-1)!);
    const answered = [{ state: "answered", optionId: "yes" }, { state: "answered", optionId: "no" }];

    await expect(both()).resolves.toMatchObject(answered);
    expect(rows.size).toBe(2);
    expect(new Set(run.ids()).size).toBe(run.ids().length);
    rows.clear();
    await expect(both()).resolves.toMatchObject(answered);
  });

  test("a swarm helper waits as long as it is given, on a row of its own even for another helper's words", async () => {
    const run = engine();
    const ask = (agentTaskId: string) =>
      createWaitForAnswer({ internalKey: "key", messageId: "m1" as Id<"messages">, agentTaskId: agentTaskId as Id<"agentTasks"> })(run.step, QUESTION, 60_000);
    await expect(ask("t1")).resolves.toMatchObject({ state: "expired" });
    expect(run.slept).toBeGreaterThanOrEqual(60_000);
    expect(run.slept).toBeLessThanOrEqual(90_000);
    expect(backend.asked[0]).toMatchObject({ agentTaskId: "t1", expiresAt: START + 60_000 });

    run.onSleep = () => answerWith({ optionId: "yes" }, [...rows.values()].at(-1)!);
    await expect(ask("t2")).resolves.toMatchObject({ state: "answered" });
    expect(rows.size).toBe(2);
  });

  test("its steps can't be taken for an approval's", async () => {
    const run = engine();
    await body()(run.step, QUESTION);
    expect(run.ids().every((id) => id.startsWith("ask:question#"))).toBe(true);
  });

  test("an answer that can't be read after the deadline is unavailable, never a no", async () => {
    const run = engine();
    run.onSleep = () => {
      answerWith({ optionId: "yes" });
      backend.down.add("runQuestions:get").add("runQuestions:expire");
    };
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "unavailable" });

    // The agent has gone on from there, so a replay that can read again does not change it.
    backend.down.clear();
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "unavailable" });
  });

  test("an answer that the wait could not read still counts when the last step reads it", async () => {
    const run = engine();
    run.onSleep = () => {
      answerWith({ optionId: "yes" });
      backend.down.add("runQuestions:get");
    };
    await expect(body()(run.step, QUESTION)).resolves.toMatchObject({ state: "answered", optionId: "yes" });
  });

  test("a question that can't be asked is unavailable at once", async () => {
    const run = engine();
    backend.down.add("runQuestions:create");
    await expect(body()(run.step, QUESTION)).resolves.toEqual({ state: "unavailable", skippedSleeps: 0 });
    expect(run.slept).toBe(0);
  });

  test("without durable steps it asks nothing", async () => {
    await expect(body()(undefined, QUESTION)).resolves.toEqual({ state: "unavailable", skippedSleeps: 0 });
    expect(backend.calls).toEqual([]);
  });

  test("cuts a long question and detail, without half an emoji", async () => {
    const run = engine();
    await body()(run.step, { ...QUESTION, question: `${"q".repeat(498)}😀 and more`, detail: "d".repeat(5_000) });
    const { question, detail } = backend.asked[0] as { question: string; detail: string };
    expect(question).toHaveLength(500);
    expect(question.isWellFormed()).toBe(true);
    expect(detail).toHaveLength(2_000);
  });
});
