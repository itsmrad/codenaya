// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { priorTurns } from "../src/features/conversations/inngest/lib/conversation-history";
import { MAX_REPLACED_MESSAGES } from "../src/features/conversations/rerun";
import { CONTINUE_MESSAGE } from "../src/features/conversations/run-progress";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createCheckpoint } from "./checkpoints";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const OWNER = "user_owner";
const runModel = { modelId: "m", label: "M" };

let t: ReturnType<typeof convexTest>;
let projectId: Id<"projects">;
let chatId: Id<"conversations">;

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers();
  t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    projectId = await ctx.db.insert("projects", { name: "App", ownerId: OWNER, updatedAt: 1 });
    chatId = await ctx.db.insert("conversations", { projectId, title: "One", updatedAt: 1 });
    const fileId = await ctx.db.insert("files", { projectId, name: "a.txt", type: "file", updatedAt: 1 });
    await ctx.db.insert("fileContents", { fileId, projectId, content: "start" });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type SendArgs = Partial<(typeof api.messageQueue.send)["_args"]>;
const send = (content: string, more: SendArgs = {}) =>
  t.mutation(api.messageQueue.send, { internalKey, ownerId: OWNER, conversationId: chatId, content, runModel, ...more });
const write = (content: string) =>
  t.run(async (ctx) => {
    const row = await ctx.db.query("fileContents").first();
    await ctx.db.patch("fileContents", row!._id, { content });
  });
const fileText = () =>
  t.run(async (ctx) => (await ctx.db.query("fileContents").first())!.content);

/** A whole run: request, checkpoint, a changed file, end. */
async function run(content: string, fields: object = {}) {
  const sent = await send(content);
  if (sent.state !== "started") throw new Error(sent.state);
  const { messageId } = sent;
  const checkpointId = await t.run((ctx) => createCheckpoint(ctx, { projectId, messageId, label: content }));
  await write(content);
  await t.mutation(api.system.updateMessageContent, { internalKey, messageId, content: "Done.", ...fields });
  const requestId = await t.run(async (ctx) =>
    (await ctx.db.query("messages").collect()).findLast((message) => message.role === "user")!._id);
  return { requestId, messageId, checkpointId };
}
const all = () => t.run((ctx) => ctx.db.query("messages").collect());
const shown = async () =>
  (await t.withIdentity({ subject: OWNER }).query(api.conversations.getMessages, { conversationId: chatId })).map(({ content }) => content);

test("puts chat and files back, keeps the old messages, and starts the new request", async () => {
  await run("one");
  const two = await run("two");
  const three = await run("three");
  const replace = { messageId: two.requestId, checkpointId: two.checkpointId, lastSeenId: three.messageId };

  expect(await send("two, better", { replace, runModel: undefined })).toEqual({ state: "idle" });
  expect(await fileText()).toBe("three");
  expect(await send("two, better", { replace })).toMatchObject({ state: "started" });
  expect(await fileText()).toBe("one");
  expect(await shown()).toEqual(["one", "Done.", "two, better", ""]);
  expect((await all()).filter(({ replacedAt }) => replacedAt !== undefined)).toHaveLength(4);

  // The files from before can come back.
  const undo = await t.run(async (ctx) =>
    (await ctx.db.query("checkpoints").collect()).find(({ label }) => label === "Before running again"));
  expect(undo).toBeDefined();
});

test("a second click finds the project busy, and later the request already replaced", async () => {
  const one = await run("one");
  const replace = { messageId: one.requestId, checkpointId: one.checkpointId, lastSeenId: one.messageId };
  const states = (await Promise.all([send("again", { replace }), send("again", { replace })])).map(({ state }) => state);
  expect(states.sort()).toEqual(["busy", "started"]);
  expect(await t.run((ctx) => ctx.db.query("queuedMessages").collect())).toEqual([]);
  const running = (await all()).find(({ status }) => status === "processing")!;
  await t.mutation(api.system.updateMessageContent, { internalKey, messageId: running._id, content: "Done." });
  expect(await send("again", { replace })).toEqual({ state: "changed" });
});

test("changes nothing when the chat, the checkpoint or the request is not what the user saw", async () => {
  const one = await run("one");
  const two = await run("two");
  const good = { messageId: one.requestId, checkpointId: one.checkpointId, lastSeenId: two.messageId };
  for (const wrong of [
    { lastSeenId: one.messageId },
    { checkpointId: null },
    { checkpointId: two.checkpointId },
    { messageId: one.messageId },
    { messageId: "nonsense" },
  ]) {
    expect(await send("again", { replace: { ...good, ...wrong } })).toEqual({ state: "changed" });
  }
  expect(await fileText()).toBe("two");
  expect(await shown()).toHaveLength(4);
});

test("refuses another user and another chat", async () => {
  const one = await run("one");
  const replace = { messageId: one.requestId, checkpointId: one.checkpointId, lastSeenId: one.messageId };
  await expect(send("again", { replace, ownerId: "user_stranger" })).rejects.toThrow("Unauthorized");
  const otherChatId = await t.run((ctx) => ctx.db.insert("conversations", { projectId, title: "Two", updatedAt: 1 }));
  expect(await send("again", { replace, conversationId: otherChatId })).toEqual({ state: "changed" });
  expect(await shown()).toEqual(["one", "Done."]);
});

test("leaves the files when the request has no checkpoint any more", async () => {
  const one = await run("one");
  await t.run((ctx) => ctx.db.delete("checkpoints", one.checkpointId));
  const replace = { messageId: one.requestId, checkpointId: null, lastSeenId: one.messageId };
  expect(await send("again", { replace })).toMatchObject({ state: "started" });
  expect(await fileText()).toBe("one");
  expect(await shown()).toEqual(["again", ""]);
});

test("refuses to replace too much", async () => {
  const one = await run("one");
  const lastSeenId = await t.run(async (ctx) => {
    let id = one.messageId;
    for (let i = 0; i < MAX_REPLACED_MESSAGES; i++) {
      id = await ctx.db.insert("messages", { conversationId: chatId, projectId, role: "assistant", content: "x", status: "completed" });
    }
    return id;
  });
  const replace = { messageId: one.requestId, checkpointId: one.checkpointId, lastSeenId };
  expect(await send("again", { replace })).toEqual({ state: "tooFar" });
});

test("an undone first build is due again, and a later memory cut goes", async () => {
  const one = await run("one", { firstBuild: true });
  await t.run((ctx) => ctx.db.patch("conversations", chatId, { contextStartsAt: Date.now() + 1000 }));
  const replace = { messageId: one.requestId, checkpointId: one.checkpointId, lastSeenId: one.messageId };
  await send("again", { replace });
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))!.firstBuildPending).toBe(true);
  expect((await t.run((ctx) => ctx.db.get("conversations", chatId)))!.contextStartsAt).toBeUndefined();
});

test("waits for an answer beside the run, and never replaces from a question asked beside one", async () => {
  const sent = await send("one");
  if (sent.state !== "started") throw new Error(sent.state);
  const asked = await send("Why?", { aside: true });
  if (asked.state !== "started") throw new Error(asked.state);
  await t.mutation(api.system.updateMessageContent, { internalKey, messageId: sent.messageId, content: "Done." });
  const [request, , question] = await all();
  const replace = { messageId: request._id, checkpointId: null, lastSeenId: asked.messageId };
  expect(await send("one, better", { replace })).toEqual({ state: "busy" });
  expect(await shown()).toHaveLength(4);

  await t.mutation(api.system.updateMessageContent, { internalKey, messageId: asked.messageId, content: "Because." });
  expect(await send("Why not?", { replace: { ...replace, messageId: question._id } })).toEqual({ state: "changed" });
  expect(await send("one, better", { replace })).toMatchObject({ state: "started" });
  expect(await shown()).toEqual(["one, better", ""]);
});

test("a goal whose rounds are replaced stops, and its waiting round goes", async () => {
  const sent = await send("Work on it", { goal: { maxRounds: 5, maxCredits: 50 } });
  if (sent.state !== "started") throw new Error(sent.state);
  await t.mutation(api.system.updateMessageContent, {
    internalKey, messageId: sent.messageId, content: "Done.", goalRound: { wroteFiles: true, verified: true, buildFailed: false },
  });
  const goals = () => t.run((ctx) => ctx.db.query("chatGoals").collect());
  expect(await goals()).toMatchObject([{ status: "active", round: 2 }]);

  const [request] = await all();
  const replace = { messageId: request._id, checkpointId: null, lastSeenId: sent.messageId };
  expect(await send("again", { replace })).toMatchObject({ state: "started" });
  expect(await goals()).toMatchObject([{ status: "stopped", endReason: "You ran an earlier request again." }]);
  expect(await t.run((ctx) => ctx.db.query("queuedMessages").collect())).toEqual([]);
});

test("a goal goes on when only a later message of the user is replaced", async () => {
  const goalId = await t.run((ctx) => ctx.db.insert("chatGoals", {
    projectId, conversationId: chatId, ownerId: OWNER, text: "Work", maxRounds: 5, maxCredits: 50,
    status: "active", round: 2, creditsUsed: 0, idleRounds: 0, updatedAt: 1,
  }));
  const one = await run("one");
  await send("again", { replace: { messageId: one.requestId, checkpointId: one.checkpointId, lastSeenId: one.messageId } });
  expect((await t.run((ctx) => ctx.db.get("chatGoals", goalId)))!.status).toBe("active");
});

test("waits and reports of replaced replies go, those of earlier replies stay", async () => {
  const one = await run("one");
  const two = await run("two");
  const wait = (messageId: Id<"messages">, status: "waiting" | "reported") => t.run((ctx) => ctx.db.insert("chatWaits", {
    projectId, conversationId: chatId, messageId, ownerId: OWNER, target: { kind: "publish" }, until: Date.now() + 1000, status,
  }));
  const kept = await wait(one.messageId, "waiting");
  const going = await wait(two.messageId, "waiting");
  const told = await wait(two.messageId, "reported");
  await send("again", { replace: { messageId: two.requestId, checkpointId: two.checkpointId, lastSeenId: two.messageId } });

  expect(await t.query(api.chatWaits.forLook, { internalKey, waitId: going })).toBeNull();
  const get = (id: Id<"chatWaits">) => t.run((ctx) => ctx.db.get("chatWaits", id));
  expect(await get(going)).toMatchObject({ status: "stopped", closed: true });
  expect(await get(told)).toMatchObject({ status: "reported", closed: true });
  expect(await get(kept)).toMatchObject({ status: "waiting" });
  expect(await get(kept)).not.toHaveProperty("closed");
});

test("a goal that has to wait takes its chat out of the archive, like any message", async () => {
  await t.run(async (ctx) => {
    await ctx.db.patch("conversations", chatId, { archivedAt: 1 });
    const other = await ctx.db.insert("conversations", { projectId, title: "Two", updatedAt: 1 });
    await ctx.db.insert("messages", { conversationId: other, projectId, role: "assistant", content: "", status: "processing" });
  });
  expect(await send("Work on it", { goal: { maxRounds: 5, maxCredits: 50 } })).toMatchObject({ state: "queued" });
  expect(await t.run((ctx) => ctx.db.get("conversations", chatId))).not.toHaveProperty("archivedAt");
});

test("a memory cleared before the request stays cleared", async () => {
  await run("one");
  vi.advanceTimersByTime(1000);
  await t.withIdentity({ subject: OWNER }).mutation(api.conversations.setFreshStart, { id: chatId, fresh: true });
  const cut = (await t.run((ctx) => ctx.db.get("conversations", chatId)))!.contextStartsAt!;
  vi.advanceTimersByTime(1000);
  const two = await run("two");
  await send("two again", { replace: { messageId: two.requestId, checkpointId: two.checkpointId, lastSeenId: two.messageId } });
  expect((await t.run((ctx) => ctx.db.get("conversations", chatId)))!.contextStartsAt).toBe(cut);
});

test("a Continue run again still reads what the stopped run got done", async () => {
  const stopped = await run("one");
  await t.run((ctx) => ctx.db.patch("messages", stopped.messageId, {
    status: "cancelled",
    steps: [{ id: "s1", kind: "tool", tool: "updateFile", targets: ["a.txt"], status: "done", startedAt: 1 }],
  }));
  const next = await run(CONTINUE_MESSAGE);
  const sent = await send(CONTINUE_MESSAGE, {
    replace: { messageId: next.requestId, checkpointId: next.checkpointId, lastSeenId: next.messageId },
  });
  if (sent.state !== "started") throw new Error(sent.state);
  expect(await fileText()).toBe("one");
  const recent = await t.query(api.system.getRecentMessages, { internalKey, conversationId: chatId });
  const turns = priorTurns(recent, sent.messageId);
  expect(turns).toHaveLength(2);
  expect(turns[1].content).toContain("Files it changed: a.txt");
});
