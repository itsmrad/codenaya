// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { currentUsage } from "../src/features/billing/credits";
import { GOAL_STOPS, MAX_GOAL_LENGTH, MAX_REMAINING_LENGTH } from "../src/features/conversations/goal";
import { MAX_QUEUED_MESSAGES } from "../src/features/conversations/message-queue";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { QUEUE_PAUSES, pauseForFailedImport } from "./messageQueue";
import { deleteProjectBatch } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const OWNER = "user_owner";
const runModel = { modelId: "m", label: "M" };
const model = { modelId: "auto" };
const LIMITS = { maxRounds: 3, maxCredits: 20 };
const TEXT = "Every page has a footer";
const wrote = { wroteFiles: true, verified: true, buildFailed: false };
const idle = { wroteFiles: false, verified: true, buildFailed: false };
const broken = { outcome: "error" as const, goalRound: { wroteFiles: true, verified: false, buildFailed: true } };

let t: ReturnType<typeof convexTest>;
let projectId: Id<"projects">;
let chatId: Id<"conversations">;
let otherChatId: Id<"conversations">;
const owner = () => t.withIdentity({ subject: OWNER });
const stranger = () => t.withIdentity({ subject: "user_stranger" });

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers();
  t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    projectId = await ctx.db.insert("projects", { name: "App", ownerId: OWNER, updatedAt: 1 });
    chatId = await ctx.db.insert("conversations", { projectId, title: "One", updatedAt: 1 });
    otherChatId = await ctx.db.insert("conversations", { projectId, title: "Two", updatedAt: 1 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type SendArgs = Partial<(typeof api.messageQueue.send)["_args"]>;
const send = (content: string, more: SendArgs = {}) =>
  t.mutation(api.messageQueue.send, { internalKey, ownerId: OWNER, conversationId: chatId, content, model, runModel, ...more });
const started = async (sent: ReturnType<typeof send>) => {
  const result = await sent;
  if (result.state !== "started") throw new Error(result.state);
  return result.messageId;
};
/** The reply of the goal's first round. */
const startGoal = (more: SendArgs = {}) => started(send(TEXT, { goal: LIMITS, ...more }));
const end = (messageId: Id<"messages">, fields: object = { goalRound: wrote }) =>
  t.mutation(api.system.updateMessageContent, { internalKey, messageId, content: "Done.", ...fields });
const stopRun = (messageId: Id<"messages">) =>
  t.mutation(api.system.updateMessageStatus, { internalKey, messageId, status: "cancelled" });
const waiting = () => t.run((ctx) => ctx.db.query("queuedMessages").collect());
const goals = () => t.run((ctx) => ctx.db.query("chatGoals").collect());
const goal = async () => (await goals())[0];
const messages = () => t.run((ctx) => ctx.db.query("messages").collect());
const report = (messageId: Id<"messages">, met: boolean, remaining = "") =>
  t.mutation(api.chatGoals.report, { internalKey, messageId, met, remaining });
/** What the server does after an ending: starts the row that is next. */
const startNext = async () => {
  const row = await t.query(api.messageQueue.next, { internalKey, projectId });
  if (!row?._id) return null;
  return await started(send(row.content!, {
    conversationId: row.conversationId, model: row.model, queued: { id: row._id, version: row.version!, asked: false },
  }));
};
const charge = (messageId: Id<"messages">, credits: number) =>
  t.mutation(api.credits.recordRunUsage, {
    internalKey, messageId, source: "platform", inputTokens: credits, outputTokens: 1, costUsd: credits / 150,
  });
const claim = (messageId: Id<"messages">, runId = "run") =>
  t.mutation(api.credits.claimExecution, { internalKey, messageId, projectId, conversationId: chatId, runId });

describe("starting", () => {
  test("stores the goal with its first message", async () => {
    const messageId = await startGoal();
    const { _id } = await goal();
    expect(await goals()).toMatchObject([{
      projectId, conversationId: chatId, ownerId: OWNER, text: TEXT, ...LIMITS, model, status: "active", round: 1, creditsUsed: 0,
    }]);
    expect(await messages()).toMatchObject([{ role: "user", content: TEXT }, { _id: messageId, status: "processing", goalId: _id }]);
  });

  test("an ordinary message never starts or joins one", async () => {
    const first = await started(send("Hi"));
    await end(first);
    expect(await goals()).toEqual([]);
    expect(await waiting()).toEqual([]);
    expect((await messages()).every(({ goalId }) => goalId === undefined)).toBe(true);
  });

  test("leaves nothing behind when it is refused, or only asked whether it may start", async () => {
    expect(await send(TEXT, { goal: LIMITS, runModel: undefined })).toEqual({ state: "idle" });
    await expect(send(TEXT, { goal: LIMITS, ownerId: "user_stranger" })).rejects.toThrow("Unauthorized");
    for (const limits of [{ maxRounds: 0, maxCredits: 5 }, { maxRounds: 21, maxCredits: 5 }, { maxRounds: 5, maxCredits: 0 }, { maxRounds: 5, maxCredits: 2.5 }]) {
      await expect(send(TEXT, { goal: limits })).rejects.toThrow("limits");
    }
    await expect(send(" ", { goal: LIMITS })).rejects.toThrow("goal");
    await expect(send("x".repeat(MAX_GOAL_LENGTH + 1), { goal: LIMITS })).rejects.toThrow("goal");
    for (const more of [{ mode: "swarm" as const }, { mode: "plan" as const }, { steer: true }]) {
      await expect(send(TEXT, { goal: LIMITS, ...more })).rejects.toThrow("Build");
    }
    const running = await started(send("Hi"));
    for (let i = 0; i < MAX_QUEUED_MESSAGES; i++) await send(`${i}`);
    expect(await send(TEXT, { goal: LIMITS })).toEqual({ state: "full" });
    expect(await goals()).toEqual([]);
    expect((await messages()).filter(({ status }) => status === "processing").map(({ _id }) => _id)).toEqual([running]);
  });

  test("a bot's conversation can't have one", async () => {
    await t.run(async (ctx) => {
      const botId = await ctx.db.insert("bots", {
        projectId, ownerId: OWNER, name: "Tidy", instructions: "Tidy up", model, toolNames: [], skillKeys: [], connectionIds: [],
        creditsPerRun: 5, creditsPerDay: 50, enabled: true, consecutiveFailures: 0, updatedAt: 1,
      });
      await ctx.db.patch("conversations", chatId, { botId });
    });
    await expect(send(TEXT, { goal: LIMITS })).rejects.toThrow("bot");
    expect(await goals()).toEqual([]);
  });

  test("a project has one at a time, over all its chats", async () => {
    const states = (await Promise.all([send(TEXT, { goal: LIMITS }), send("Another", { goal: LIMITS, conversationId: otherChatId })]))
      .map(({ state }) => state);
    expect(states.sort()).toEqual(["goal", "started"]);
    // Also before anything is taken for the run.
    expect(await send("Another", { goal: LIMITS, runModel: undefined })).toEqual({ state: "goal" });
    expect(await goals()).toHaveLength(1);
    await owner().mutation(api.chatGoals.stop, { goalId: (await goal())._id });
    expect(await send("Another", { goal: LIMITS })).toMatchObject({ state: "queued" });
  });

  test("during a run it waits, after all the user sends", async () => {
    const running = await started(send("First"));
    await send(TEXT, { goal: LIMITS });
    await send("Second");
    expect((await owner().query(api.messageQueue.list, { conversationId: chatId })).map(({ content, goal }) => [content, goal]))
      .toEqual([["Second", undefined], [TEXT, true]]);
    await end(running);
    await end((await startNext())!);
    const round = await startNext();
    expect((await messages()).at(-1)).toMatchObject({ _id: round, goalId: (await goal())._id });
    expect(await goal()).toMatchObject({ round: 1, status: "active" });
  });
});

describe("after a round", () => {
  test("the next one waits and starts, with what is left and the same model", async () => {
    const first = await startGoal();
    await report(first, false, "- The settings page");
    expect(await end(first)).toBe(true);
    const { _id } = await goal();
    expect(await waiting()).toMatchObject([{
      goalId: _id, model, conversationId: chatId,
      content: "Keep working on the goal (round 2 of 3).\n\nStill open after the last round:\n- The settings page",
    }]);
    expect(await goal()).toMatchObject({ round: 2, status: "active" });
    // A repeated ending adds no second round.
    expect(await end(first)).toBe(true);
    expect(await waiting()).toHaveLength(1);
    const second = await startNext();
    expect((await messages()).at(-1)).toMatchObject({ _id: second, goalId: _id, status: "processing" });
    expect(await waiting()).toEqual([]);
  });

  test("it ends when the goal is reached", async () => {
    const first = await startGoal();
    await report(first, false, "Not yet");
    await report(first, true);
    expect(await end(first)).toBe(false);
    expect(await goal()).toMatchObject({ status: "reached", round: 1 });
    expect((await goal()).endReason).toBeUndefined();
    expect(await waiting()).toEqual([]);
  });

  test("an old report doesn't count for a later round", async () => {
    const first = await startGoal();
    await report(first, true);
    await end(first, broken);
    const second = (await startNext())!;
    await end(second);
    expect(await goal()).toMatchObject({ status: "active", round: 3 });
    expect((await waiting())[0].content).toBe("Keep working on the goal (round 3 of 3).");
  });

  test("a build with errors neither pauses the queue nor stops the goal", async () => {
    const first = await startGoal();
    await send("Mine");
    expect(await end(first, broken)).toBe(true);
    expect((await waiting()).map(({ content, paused }) => [content.split("\n")[0], paused])).toEqual([
      ["Mine", undefined], ["Keep working on the goal (round 2 of 3).", undefined],
    ]);
    expect((await waiting())[1].content).toContain("Fix them first");
    // The user's message goes first, then the goal goes on.
    const mine = (await startNext())!;
    expect((await messages()).at(-1)?.goalId).toBeUndefined();
    expect(await end(mine)).toBe(true);
    await startNext();
    expect((await messages()).at(-1)).toMatchObject({ goalId: (await goal())._id });
  });

  test("the same ending does pause the queue when the goal ends with it", async () => {
    const first = await startGoal({ goal: { maxRounds: 1, maxCredits: 5 } });
    await send("Mine");
    expect(await end(first, broken)).toBe(false);
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.rounds });
    expect(await waiting()).toMatchObject([{ content: "Mine", paused: expect.any(String) }]);
  });

  test("a message sent while the round waits goes before it", async () => {
    await end(await startGoal());
    const mine = await started(send("Mine"));
    await send("Mine too");
    expect((await waiting()).sort((a, b) => a.position - b.position).map(({ content }) => content)).toEqual([
      "Mine too", "Keep working on the goal (round 2 of 3).",
    ]);
    await end(mine);
    await end((await startNext())!);
    await startNext();
    expect((await messages()).at(-1)?.goalId).toBeDefined();
  });
});

describe("it stops by itself", () => {
  const expectStopped = async (reason: string) => {
    expect(await goal()).toMatchObject({ status: "stopped", endReason: reason });
    expect(await waiting()).toEqual([]);
    expect(await startNext()).toBeNull();
    // For good: a message sent later starts no round.
    await end(await started(send("Later")));
    expect(await waiting()).toEqual([]);
  };

  test("after its last round", async () => {
    let round: Id<"messages"> | null = await startGoal();
    let rounds = 0;
    for (; round && rounds < 10; rounds++) {
      await end(round);
      round = await startNext();
    }
    expect(rounds).toBe(LIMITS.maxRounds);
    await expectStopped(GOAL_STOPS.rounds);
  });

  test("after two rounds without changes", async () => {
    await end(await startGoal());
    await end((await startNext())!, { goalRound: idle });
    expect(await goal()).toMatchObject({ status: "active", idleRounds: 1 });
    await end((await startNext())!, { goalRound: idle });
    await expectStopped(GOAL_STOPS.idle);
  });

  test("with its credits used, over all rounds", async () => {
    const first = await startGoal({ goal: { maxRounds: 20, maxCredits: 10 } });
    await charge(first, 6);
    await end(first);
    expect(await goal()).toMatchObject({ creditsUsed: 6, status: "active" });
    const second = (await startNext())!;
    await charge(second, 4);
    await end(second, { goalRound: wrote, stoppedByLimit: true });
    expect(await goal()).toMatchObject({ creditsUsed: 10 });
    await expectStopped(GOAL_STOPS.credits);
  });

  test("when the account ran out", async () => {
    await end(await startGoal(), { goalRound: wrote, stoppedByLimit: true });
    await expectStopped(GOAL_STOPS.limit);
  });

  test("at the project's limit for one run, which is not the account running out", async () => {
    await end(await startGoal(), { goalRound: wrote, stoppedByLimit: true, ending: "run_limit" });
    await expectStopped(GOAL_STOPS.runLimit);
  });

  test("when the agent is stuck, though it changed files", async () => {
    await end(await startGoal(), { goalRound: wrote, stuck: { reason: "repeated-error" } });
    await expectStopped(GOAL_STOPS.stuck);
  });

  test("when the run failed or was refused, even if it had reported the goal as met", async () => {
    const first = await startGoal();
    await report(first, true);
    await end(first, { outcome: "error" });
    await expectStopped(GOAL_STOPS.error);
  });

  test("when the run is lost", async () => {
    await startGoal();
    vi.advanceTimersByTime(60 * 60_000);
    await t.mutation(internal.maintenance.failLostMessageRuns, {});
    await expectStopped(GOAL_STOPS.error);
  });

  test("when nothing starts its next round", async () => {
    await end(await startGoal());
    vi.advanceTimersByTime(91_000);
    await t.finishInProgressScheduledFunctions();
    expect(await goal()).toMatchObject({ status: "stopped", endReason: "The next message couldn't be started." });
    expect(await waiting()).toEqual([]);
  });

  test.each([true, false])("when its next round is refused (its own row: %s)", async (one) => {
    await end(await startGoal());
    const [{ _id }] = await waiting();
    await t.mutation(api.messageQueue.pause, { internalKey, projectId, ...(one ? { queuedId: _id } : {}), reason: "No credits left." });
    await expectStopped("No credits left.");
  });

  test("when a message the user sent in between fails", async () => {
    const first = await startGoal();
    await send("Mine");
    await end(first);
    await end((await startNext())!, { outcome: "error" });
    await expectStopped("The last run ended with a problem.");
  });

  test("also behind a full queue in the project", async () => {
    const running = await startGoal();
    await t.run(async (ctx) => {
      for (let i = 0; i < 50; i++) {
        await ctx.db.insert("queuedMessages", { projectId, conversationId: otherChatId, content: `${i}`, position: i, version: 0 });
      }
    });
    await end(running);
    await t.mutation(api.messageQueue.pause, { internalKey, projectId });
    expect(await goal()).toMatchObject({ status: "stopped" });
    expect((await waiting()).every(({ paused, goalId }) => paused !== undefined && !goalId)).toBe(true);
  });
});

describe("the user stops it", () => {
  test("with Stop, during a round", async () => {
    const first = await startGoal();
    await report(first, true);
    await stopRun(first);
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.cancelled });
    expect(await waiting()).toEqual([]);
    // The stopped run's late ending changes nothing.
    expect(await end(first)).toBe(false);
    expect(await waiting()).toEqual([]);
  });

  test("with a Stop that lands after the round ended, also when the next one has started", async () => {
    const first = await startGoal();
    await end(first);
    const second = (await startNext())!;
    await stopRun(first);
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.cancelled });
    await end(second);
    expect(await waiting()).toEqual([]);
  });

  test("with Stop between two rounds", async () => {
    await end(await startGoal());
    await t.mutation(api.messageQueue.pause, { internalKey, projectId });
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.cancelled });
    expect(await startNext()).toBeNull();
  });

  test("with Stop during a message of their own", async () => {
    const first = await startGoal();
    await send("Mine");
    await end(first);
    await stopRun((await startNext())!);
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.cancelled });
    expect(await waiting()).toEqual([]);
  });

  test("with Stop goal: the round that is going finishes and is counted, no other starts", async () => {
    const first = await startGoal();
    const { _id } = await goal();
    await owner().mutation(api.chatGoals.stop, { goalId: _id });
    expect((await messages()).at(-1)).toMatchObject({ status: "processing" });
    await charge(first, 3);
    await report(first, true);
    expect(await end(first)).toBe(false);
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.user, creditsUsed: 3 });
    expect(await waiting()).toEqual([]);
  });

  test("with Stop goal while its round waits", async () => {
    await end(await startGoal());
    const row = (await t.query(api.messageQueue.next, { internalKey, projectId }))!;
    await owner().mutation(api.chatGoals.stop, { goalId: (await goal())._id });
    expect(await waiting()).toEqual([]);
    // The server had already read it.
    expect(await send(row.content!, { queued: { id: row._id!, version: 0, asked: false } })).toEqual({ state: "gone" });
    // Stopping twice keeps the first reason.
    await owner().mutation(api.chatGoals.stop, { goalId: (await goal())._id });
    expect(await goal()).toMatchObject({ endReason: GOAL_STOPS.user });
  });

  test("by removing its waiting round", async () => {
    await end(await startGoal());
    await owner().mutation(api.messageQueue.remove, { id: (await waiting())[0]._id });
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.removed });
    expect(await waiting()).toEqual([]);
  });
});

test("its waiting round can't be edited, moved or combined", async () => {
  const first = await startGoal();
  await send("A");
  await send("B");
  await end(first);
  const round = (await waiting()).find(({ goalId }) => goalId)!;
  const [a, b] = (await waiting()).filter(({ goalId }) => !goalId);
  await expect(owner().mutation(api.messageQueue.update, { id: round._id, content: "Do more" })).rejects.toThrow("goal");
  await expect(owner().mutation(api.messageQueue.move, { id: round._id, direction: "up" })).rejects.toThrow("goal");
  await owner().mutation(api.messageQueue.move, { id: b._id, direction: "down" });
  expect(await waiting()).toEqual(expect.arrayContaining([a, b, round]));
  await owner().mutation(api.messageQueue.combine, { conversationId: chatId });
  expect((await waiting()).map(({ content, goalId }) => [content, goalId])).toEqual(
    expect.arrayContaining([["A\n\nB", undefined], [round.content, round.goalId]]),
  );
  expect(await waiting()).toHaveLength(2);
});

describe("the credit limit inside a round", () => {
  const account = (periodUsed: number) =>
    t.run((ctx) => ctx.db.insert("creditAccounts", { userId: OWNER, plan: "pro", ...currentUsage(null, Date.now()), periodUsed }));

  test("is what the goal has left", async () => {
    await account(0);
    const first = await startGoal({ goal: { maxRounds: 5, maxCredits: 8 } });
    expect(await claim(first)).toMatchObject({ allowed: true, limit: 8 });
    await charge(first, 5);
    await end(first);
    const second = (await startNext())!;
    expect(await claim(second, "run-2")).toMatchObject({ allowed: true, limit: 3 });
    expect(await t.query(api.chatGoals.getForRun, { internalKey, messageId: second })).toEqual({
      text: TEXT, round: 2, maxRounds: 5, creditsLeft: 3,
    });
    // A replay keeps it.
    expect(await claim(second, "run-2")).toMatchObject({ limit: 3 });
  });

  test("is the account's when that is less", async () => {
    await t.run((ctx) => ctx.db.insert("creditAccounts", { userId: OWNER, plan: "free", ...currentUsage(null, Date.now()), periodUsed: 16 }));
    expect(await claim(await startGoal())).toMatchObject({ allowed: true, limit: 4 });
  });

  test("isn't there on the user's own key, where the rounds are the limit", async () => {
    const keyId = await t.run((ctx) => ctx.db.insert("aiProviderKeys", {
      userId: OWNER, provider: "openrouter", label: "Mine", secretRef: "ref", maskedPreview: "x", status: "active", createdAt: 1, updatedAt: 1,
      kekProvider: "local", kekKeyId: "k", wrappedDek: "w", ciphertext: "c", iv: "i", authTag: "a",
    }));
    const first = await startGoal({ model: { keyId, modelId: "m" }, runModel: { keyId, modelId: "m", label: "M" } });
    expect(await claim(first)).toMatchObject({ allowed: true, limit: null });
    await t.mutation(api.credits.recordRunUsage, { internalKey, messageId: first, source: "byok", inputTokens: 1, outputTokens: 1, costUsd: 50 });
    await end(first);
    expect(await goal()).toMatchObject({ creditsUsed: 0, status: "active" });
    expect(await owner().query(api.chatGoals.latest, { conversationId: chatId })).toMatchObject({ ownKey: true });
  });

  test("doesn't change for other messages", async () => {
    await account(0);
    const { limit } = await claim(await started(send("Hi")));
    expect(limit).toBeGreaterThan(8);
  });

  test("counts what a run is charged after it ended, once", async () => {
    const first = await startGoal();
    await charge(first, 3);
    await end(first);
    await t.mutation(api.credits.recordRunUsage, {
      internalKey, messageId: first, source: "platform", part: "title", inputTokens: 1, outputTokens: 1, costUsd: 1 / 150,
    });
    expect(await goal()).toMatchObject({ creditsUsed: 4 });
  });
});

describe("who may do what", () => {
  test("another user can neither read nor stop a goal", async () => {
    await end(await startGoal());
    const { _id } = await goal();
    await expect(stranger().query(api.chatGoals.latest, { conversationId: chatId })).rejects.toThrow("Unauthorized");
    await expect(stranger().mutation(api.chatGoals.stop, { goalId: _id })).rejects.toThrow("Unauthorized");
    await expect(stranger().mutation(api.messageQueue.remove, { id: (await waiting())[0]._id })).rejects.toThrow("Unauthorized");
    await expect(t.query(api.chatGoals.latest, { conversationId: chatId })).rejects.toThrow();
    await expect(t.mutation(api.chatGoals.stop, { goalId: _id })).rejects.toThrow();
    expect(await goal()).toMatchObject({ status: "active" });
    expect(await waiting()).toHaveLength(1);
  });

  test("alerts a device once the goal ends, not after each round", async () => {
    vi.stubEnv("WEB_PUSH_PUBLIC_KEY", `BA${"A".repeat(85)}`);
    vi.stubEnv("WEB_PUSH_PRIVATE_KEY", "A".repeat(43));
    await t.run((ctx) => ctx.db.insert("pushSubscriptions", {
      userId: OWNER, endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "p", auth: "a", updatedAt: 1, needsYou: true, finished: true, failed: true,
    }));
    const alerts = async () =>
      (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()))
        .filter(({ name }) => name.startsWith("pushSend")).map(({ args }) => args[0].kind);
    await end(await startGoal());
    await end((await startNext())!, broken);
    expect(await alerts()).toEqual([]);
    await end((await startNext())!);
    expect(await goal()).toMatchObject({ status: "stopped", endReason: GOAL_STOPS.rounds });
    expect(await alerts()).toEqual(["finished"]);
  });

  test("the next round knows which environment variables were asked for, and other questions don't count", async () => {
    const ask = (messageId: Id<"messages">, invocationId: string, envVarName?: string) => t.mutation(api.runQuestions.create, {
      internalKey, messageId, invocationId, question: "Which?", options: [{ id: "skip", label: "Not now" }],
      expiresAt: Date.now() + 60_000, ...(envVarName ? { envVarName } : {}),
    });
    const first = await startGoal();
    await ask(first, "one", "MAPS_KEY");
    await ask(first, "one", "MAPS_KEY");
    await ask(first, "two", "MAPS_KEY");
    await ask(first, "three");
    await end(first);
    const second = (await startNext())!;
    expect(await t.query(api.chatGoals.getForRun, { internalKey, messageId: second })).toMatchObject({ round: 2, askedEnvVars: ["MAPS_KEY"] });
  });

  test("the agent's functions need the internal key", async () => {
    const messageId = await startGoal();
    await expect(t.query(api.chatGoals.getForRun, { internalKey: "no", messageId })).rejects.toThrow("Invalid internal key");
    await expect(t.mutation(api.chatGoals.report, { internalKey: "no", messageId, met: true, remaining: "" })).rejects.toThrow("Invalid internal key");
  });

  test("a report counts only for a goal's run that is going", async () => {
    const first = await startGoal();
    await report(first, false, ` ${"x".repeat(MAX_REMAINING_LENGTH + 5)}`);
    expect((await goal()).report?.remaining).toHaveLength(MAX_REMAINING_LENGTH);
    await end(first, { outcome: "error" });
    await report(first, true);
    expect((await goal()).report?.met).toBe(false);
    const other = await started(send("Hi"));
    await report(other, true);
    expect(await t.query(api.chatGoals.getForRun, { internalKey, messageId: other })).toBeNull();
    expect((await goal()).report?.messageId).toBe(first);
  });

  test("the chat shows its newest goal", async () => {
    expect(await owner().query(api.chatGoals.latest, { conversationId: chatId })).toBeNull();
    await end(await startGoal({ goal: { maxRounds: 1, maxCredits: 5 } }));
    expect(await owner().query(api.chatGoals.latest, { conversationId: chatId })).toMatchObject({
      text: TEXT, status: "stopped", endReason: GOAL_STOPS.rounds, round: 1, maxRounds: 1, maxCredits: 5, ownKey: false,
    });
    await startGoal();
    expect(await owner().query(api.chatGoals.latest, { conversationId: chatId })).toMatchObject({ status: "active" });
    expect(await owner().query(api.chatGoals.latest, { conversationId: otherChatId })).toBeNull();
  });
});

test("goes with its project", async () => {
  await end(await startGoal());
  while (!(await t.run((ctx) => deleteProjectBatch(ctx, projectId))));
  expect(await goals()).toEqual([]);
  expect(await waiting()).toEqual([]);
});

describe("deleting the chat", () => {
  const remove = (subject = OWNER) =>
    t.withIdentity({ subject }).mutation(api.conversations.removeMany, { projectId, ids: [chatId] });

  test("deletes its goals, so the project can have another", async () => {
    await end(await startGoal(), { outcome: "error" });
    await end(await startGoal());
    expect((await goals()).map(({ status }) => status)).toEqual(["stopped", "active"]);
    await expect(remove("user_stranger")).rejects.toThrow("Unauthorized");
    expect(await goals()).toHaveLength(2);

    await remove();
    expect(await waiting()).toEqual([]);
    expect((await goals()).map(({ status }) => status)).toEqual(["stopped"]);
    // Another tab can still show the chat.
    expect(await owner().query(api.chatGoals.latest, { conversationId: chatId })).toBeNull();
    await startGoal({ conversationId: otherChatId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await goals()).toMatchObject([{ conversationId: otherChatId, status: "active" }]);
  });

  test("leaves another chat's goal alone", async () => {
    await end(await startGoal({ conversationId: otherChatId }));
    await remove();
    expect(await goals()).toMatchObject([{ conversationId: otherChatId, status: "active" }]);
    expect(await waiting()).toHaveLength(1);
  });
});

test("a round that used up its steps goes on, and holds no message of the user back", async () => {
  const first = await startGoal();
  await send("Mine");
  await end(first, { goalRound: wrote, ending: "step_limit" });
  expect(await waiting()).toMatchObject([{ content: "Mine" }, { goalId: (await goal())._id }]);
  expect((await waiting()).map(({ paused }) => paused)).toEqual([undefined, undefined]);
  expect(await goal()).toMatchObject({ status: "active", round: 2 });
});

test("a goal that waits for an import stops when that import fails", async () => {
  await t.run((ctx) => ctx.db.patch("projects", projectId, { importStatus: "importing", updatedAt: Date.now() }));
  expect(await send(TEXT, { goal: LIMITS })).toMatchObject({ state: "queued" });
  await t.run((ctx) => pauseForFailedImport(ctx, projectId));
  expect(await goal()).toMatchObject({ status: "stopped", endReason: QUEUE_PAUSES.importFailed });
  expect(await waiting()).toEqual([]);
});
