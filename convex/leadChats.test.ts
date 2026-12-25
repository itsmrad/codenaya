// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LEAD_CREDITS_REFUSAL } from "../src/features/conversations/lead-chat";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";

const setup = () => convexTest(schema, modules);
let t: ReturnType<typeof setup>;
let projectId: Id<"projects">;
let leadId: Id<"conversations">;
let messageId: Id<"messages">;

const as = (subject: string) => t.withIdentity({ subject });
const create = (maxChats: number, subject = ALICE, maxCredits = 10) => as(subject).mutation(api.leadChats.create, { projectId, title: "Lead", maxChats, maxCredits });
const reply = (conversationId: Id<"conversations">, status: "processing" | "completed" | "cancelled" = "processing", content = "") =>
  t.run((ctx) => ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content, status }));
const start = (title: string, task = "Build it", from = messageId) =>
  t.mutation(api.leadChats.startChat, { internalKey, messageId: from, title, task });
const started = async (title: string) => {
  const chat = await start(title);
  if ("refused" in chat) throw new Error(chat.refused);
  return chat.conversationId;
};
const overview = (subject = ALICE) => as(subject).query(api.leadChats.overview, { conversationId: leadId });
const queued = () => t.run((ctx) => ctx.db.query("queuedMessages").take(50));

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  t = setup();
  projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 }));
  leadId = await create(2);
  messageId = await reply(leadId);
});
afterEach(() => vi.unstubAllEnvs());

test("each task waits in a chat of its own, in order, up to the user's limit", async () => {
  const page = await started("Page");
  await started("Form");
  expect(await start("Third")).toEqual({ refused: expect.stringContaining("2 chats") });
  const waiting = (await queued()).sort((a, b) => a.position - b.position);
  expect(waiting.map(({ content, paused }) => [content, paused])).toEqual([["Build it", undefined], ["Build it", undefined]]);
  expect(waiting[0].conversationId).toBe(page);
  expect(waiting[1].position).toBeGreaterThan(waiting[0].position);
  expect(await overview()).toMatchObject({ maxChats: 2, started: 2, chats: [{ title: "Page", state: "waiting" }, { title: "Form", state: "waiting" }] });
});

test("a repeated call starts nothing twice, and a deleted chat gives no new one", async () => {
  const page = await started("Page");
  expect(await start(" Page ")).toEqual({ conversationId: page, left: 1 });
  expect(await queued()).toHaveLength(1);
  await started("Form");
  await t.run((ctx) => ctx.db.delete("conversations", page));
  expect(await start("Third")).toHaveProperty("refused");
});

test("a lead chat's name has the limit of a rename", async () => {
  const named = (title: string) => as(ALICE).mutation(api.leadChats.create, { projectId, title, maxChats: 1, maxCredits: 1 });
  for (const title of [" ", "x".repeat(101)]) {
    await expect(named(title)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
  }
  const id = await named(` ${"x".repeat(100)} `);
  expect((await t.run((ctx) => ctx.db.get("conversations", id)))?.title).toBe("x".repeat(100));
});

test("shows how each chat is doing", async () => {
  const chat = await started("Page");
  const state = async () => (await overview())?.chats[0].state;
  const [row] = await queued();
  await t.run((ctx) => ctx.db.patch("queuedMessages", row._id, { paused: "You stopped the run." }));
  expect(await state()).toBe("paused");
  await t.run((ctx) => ctx.db.delete("queuedMessages", row._id));
  const run = await reply(chat);
  expect(await state()).toBe("working");
  await t.run((ctx) => ctx.db.patch("messages", run, { status: "completed", content: "x".repeat(2_000) }));
  expect(await state()).toBe("done");
  const read = await t.query(api.leadChats.forAgent, { internalKey, messageId });
  expect(read).toMatchObject({ left: 1, chats: [{ title: "Page", state: "Done" }] });
  expect(read?.chats[0].reply).toHaveLength(1_000);
  await t.run((ctx) => ctx.db.patch("messages", run, { status: "cancelled" }));
  expect(await state()).toBe("stopped");
});

test("only a lead's running reply starts chats: not an ended one, an ordinary chat, or a chat a lead started", async () => {
  const chat = await started("Page");
  expect(await start("More", "Build it", await reply(chat))).toHaveProperty("refused");
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
  expect(await start("Form")).toHaveProperty("refused");
  expect(await t.query(api.leadChats.forAgent, { internalKey, messageId })).toBeNull();
});

test("refuses an empty or endless task and one with a key in it", async () => {
  expect(await start("Page", " ")).toHaveProperty("refused");
  expect(await start(" ")).toHaveProperty("refused");
  expect(await start("Page", "x".repeat(1_000_000))).toHaveProperty("refused");
  expect(await start("Page", `Use sk_live_${"a1B2".repeat(8)}`)).toHaveProperty("refused");
  expect(await queued()).toHaveLength(0);
});

test("another user is refused, and so are a wrong limit and a wrong key", async () => {
  await expect(create(2, BOB)).rejects.toThrow();
  await expect(overview(BOB)).rejects.toThrow();
  await expect(t.query(api.leadChats.overview, { conversationId: leadId })).rejects.toThrow();
  for (const maxChats of [0, 11, 1.5]) await expect(create(maxChats)).rejects.toThrow();
  for (const maxCredits of [0, 1.5, Infinity]) await expect(create(2, ALICE, maxCredits)).rejects.toThrow();
  await expect(t.query(api.leadChats.creditsForRun, { internalKey: "wrong", messageId })).rejects.toThrow();
  await expect(t.mutation(api.leadChats.startChat, { internalKey: "wrong", messageId, title: "Page", task: "Build it" })).rejects.toThrow();
  await expect(t.query(api.leadChats.forAgent, { internalKey: "wrong", messageId })).rejects.toThrow();
});

describe("changing the limits", () => {
  const setLimits = (maxChats: number, maxCredits: number, subject = ALICE, conversationId = leadId) =>
    as(subject).mutation(api.leadChats.setLimits, { conversationId, maxChats, maxCredits });

  test("lets the lead start more, and keeps what it used", async () => {
    await started("Page");
    await started("Form");
    await t.run((ctx) => ctx.db.patch("conversations", leadId, { lead: { maxChats: 2, started: 2, maxCredits: 10, creditsUsed: 11 } }));
    expect(await start("Third")).toHaveProperty("refused");
    await setLimits(3, 30);
    expect(await overview()).toMatchObject({ maxChats: 3, started: 2, maxCredits: 30, creditsUsed: 11 });
    expect(await start("Third")).toMatchObject({ left: 0 });
  });

  test("allows no fewer chats than are started; fewer credits stop what comes next", async () => {
    await started("Page");
    await started("Form");
    await expect(setLimits(1, 10)).rejects.toThrow("2 to 10 chats");
    await t.run((ctx) => ctx.db.patch("conversations", leadId, { lead: { maxChats: 3, started: 2, maxCredits: 10, creditsUsed: 5 } }));
    await setLimits(3, 5);
    expect(await start("Third")).toEqual({ refused: expect.stringContaining("5 credits") });
  });

  test("is for its owner, within the limits, and for lead chats alone", async () => {
    await expect(setLimits(3, 10, BOB)).rejects.toThrow();
    await expect(t.mutation(api.leadChats.setLimits, { conversationId: leadId, maxChats: 3, maxCredits: 10 })).rejects.toThrow();
    for (const [chats, credits] of [[0, 10], [11, 10], [2.5, 10], [3, 0], [3, 1.5]]) await expect(setLimits(chats, credits)).rejects.toThrow();
    const page = await started("Page");
    await expect(setLimits(3, 10, ALICE, page)).rejects.toThrow("leads no others");
    await t.run((ctx) => ctx.db.delete("conversations", page));
    await expect(setLimits(3, 10, ALICE, page)).rejects.toThrow("no longer exists");
    expect(await overview()).toMatchObject({ maxChats: 2, maxCredits: 10 });
  });
});

test("a message to a lead always runs read-only, and never starts a goal", async () => {
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
  const send = (more: object) => t.mutation(api.messageQueue.send, {
    internalKey, ownerId: ALICE, conversationId: leadId, content: "Plan a shop", runModel: { modelId: "m", label: "M" }, ...more,
  });
  await expect(send({ goal: { maxRounds: 2, maxCredits: 5 } })).rejects.toThrow();
  const sent = await send({ mode: "swarm" });
  if (!("messageId" in sent)) throw new Error("not started");
  expect(await t.run((ctx) => ctx.db.get("messages", sent.messageId))).toMatchObject({ mode: "plan" });
});

test("a started chat runs on the lead's model", async () => {
  await t.run((ctx) => ctx.db.patch("messages", messageId, { runModel: { modelId: "m", label: "M" } }));
  await started("Page");
  expect(await queued()).toMatchObject([{ model: { modelId: "m" } }]);
});

describe("the credit limit", () => {
  const runModel = { modelId: "m", label: "M" };
  /** Ends whatever runs, and starts the task that waits in `conversationId` as the send route does. */
  const begin = async (conversationId: Id<"conversations">) => {
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
    const row = (await queued()).find((one) => one.conversationId === conversationId)!;
    const sent = await t.mutation(api.messageQueue.send, {
      internalKey, ownerId: ALICE, conversationId, content: row.content, runModel, queued: { id: row._id, version: row.version, asked: false },
    });
    if (!("messageId" in sent)) throw new Error(sent.state);
    return sent.messageId;
  };
  const claim = (id: Id<"messages">, conversationId: Id<"conversations">) =>
    t.mutation(api.credits.claimExecution, { internalKey, messageId: id, projectId, conversationId, runId: "run" });
  const spend = (id: Id<"messages">, credits: number) => t.mutation(api.credits.recordRunUsage, {
    internalKey, messageId: id, source: "platform", inputTokens: credits, outputTokens: 1, costUsd: credits / 150,
  });
  const finish = (id: Id<"messages">) => t.mutation(api.system.updateMessageContent, { internalKey, messageId: id, content: "Done" });

  test("holds over all the chats a lead started", async () => {
    const page = await started("Page");
    const form = await started("Form");
    const first = await begin(page);
    expect(await claim(first, page)).toMatchObject({ allowed: true, limit: 10 });
    expect(await t.query(api.leadChats.creditsForRun, { internalKey, messageId: first })).toEqual({ creditsLeft: 10 });
    await spend(first, 7);
    await finish(first);
    expect(await overview()).toMatchObject({ creditsUsed: 7, maxCredits: 10 });

    const second = await begin(form);
    expect(await claim(second, form)).toMatchObject({ allowed: true, limit: 3 });
    await spend(second, 4);
    await finish(second);
    expect((await overview())?.creditsUsed).toBe(11);
    expect(await t.query(api.leadChats.forAgent, { internalKey, messageId: await reply(leadId) })).toMatchObject({ creditsLeft: 0 });
  });

  test("counts what a run is charged after it ended, once", async () => {
    const page = await started("Page");
    const run = await begin(page);
    await claim(run, page);
    await spend(run, 3);
    await finish(run);
    await t.mutation(api.credits.recordRunUsage, {
      internalKey, messageId: run, source: "platform", part: "title", inputTokens: 1, outputTokens: 1, costUsd: 1 / 150,
    });
    expect((await overview())?.creditsUsed).toBe(4);
  });

  test("starts nothing once it is used up or the lead is deleted, but does not bind the user's own request", async () => {
    const page = await started("Page");
    await t.run((ctx) => ctx.db.patch("conversations", leadId, { lead: { maxChats: 2, started: 1, maxCredits: 10, creditsUsed: 10 } }));
    expect(await start("Form")).toEqual({ refused: expect.stringContaining("10 credits") });
    const task = await begin(page);
    expect(await claim(task, page)).toMatchObject({ allowed: false, reason: LEAD_CREDITS_REFUSAL });
    await t.run((ctx) => ctx.db.delete("conversations", leadId));
    expect(await claim(task, page)).toMatchObject({ allowed: false });
    await finish(task);
    const own = await t.mutation(api.messageQueue.send, { internalKey, ownerId: ALICE, conversationId: page, content: "Go on", runModel });
    if (!("messageId" in own)) throw new Error(own.state);
    expect(await t.query(api.leadChats.creditsForRun, { internalKey, messageId: own.messageId })).toBeNull();
    expect(await claim(own.messageId, page)).toMatchObject({ allowed: true });
  });
});

test("a question beside the lead's run starts nothing", async () => {
  await t.run((ctx) => ctx.db.patch("messages", messageId, { aside: true }));
  expect(await start("Page")).toHaveProperty("refused");
});

test("running the lead's request again holds back the chats it started that still wait", async () => {
  const requestId = await t.run((ctx) => ctx.db.insert("messages", { conversationId: leadId, projectId, role: "user", content: "Start" }));
  const replyId = await reply(leadId);
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
  await start("Page", "Build it", replyId);
  await t.run((ctx) => ctx.db.patch("messages", replyId, { status: "completed" }));
  await t.mutation(api.messageQueue.send, {
    internalKey, ownerId: ALICE, conversationId: leadId, content: "Start", runModel: { modelId: "m", label: "M" },
    replace: { messageId: requestId, checkpointId: null, lastSeenId: replyId },
  });
  expect((await overview())?.chats).toMatchObject([{ title: "Page", state: "paused" }]);
});

test("a waiting task can't be combined with the owner's swarm message, whose run has no limit", async () => {
  const chatId = await t.run(async (ctx) => {
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Shop", updatedAt: 1, startedBy: leadId });
    const row = { projectId, conversationId, version: 0 };
    await ctx.db.insert("queuedMessages", { ...row, content: "Build the shop", position: 1, leadId });
    await ctx.db.insert("queuedMessages", { ...row, content: "And a blog", position: 2, mode: "swarm" });
    await ctx.db.insert("queuedMessages", { ...row, content: "Use green", position: 3 });
    return conversationId;
  });
  const combine = () => as(ALICE).mutation(api.messageQueue.combine, { conversationId: chatId });
  const waiting = () => t.run(async (ctx) => (await ctx.db.query("queuedMessages").collect()).map(({ content }) => content));
  await expect(combine()).rejects.toThrow("can't be combined with a swarm message");
  expect(await waiting()).toEqual(["Build the shop", "And a blog", "Use green"]);

  await t.run(async (ctx) => {
    for await (const row of ctx.db.query("queuedMessages")) if (row.mode) await ctx.db.patch("queuedMessages", row._id, { mode: undefined });
  });
  await combine();
  expect(await waiting()).toHaveLength(1);
});
