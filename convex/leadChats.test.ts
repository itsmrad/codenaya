// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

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
const create = (maxChats: number, subject = ALICE) => as(subject).mutation(api.leadChats.create, { projectId, title: "Lead", maxChats });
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
  await expect(t.mutation(api.leadChats.startChat, { internalKey: "wrong", messageId, title: "Page", task: "Build it" })).rejects.toThrow();
  await expect(t.query(api.leadChats.forAgent, { internalKey: "wrong", messageId })).rejects.toThrow();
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
