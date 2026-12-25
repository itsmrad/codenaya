// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { DELETED_CHAT_LABEL } from "./conversations";
import { readFileContent } from "./fileContents";
import { CASCADE_BATCH_SIZE } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const conflict = { data: { code: "CONFLICT" } };

// Real per-transaction limits, so a batch that would overflow them fails here.
const setup = () => convexTest({ schema, modules, transactionLimits: true });
let t: ReturnType<typeof setup>;
let projectId: Id<"projects">;
let chat: Id<"conversations">;
let other: Id<"conversations">;

const as = (subject: string) => t.withIdentity({ subject });
const remove = (ids = [chat], subject = ALICE, project = projectId) =>
  as(subject).mutation(api.conversations.removeMany, { projectId: project, ids });
const finish = () => t.finishAllScheduledFunctions(vi.runAllTimers);
const count = (table: TableNames) =>
  t.run(async (ctx) => {
    let rows = 0;
    // One at a time: collecting large ones would overflow the test's own read limit.
    for await (const row of ctx.db.query(table)) if (row) rows += 1;
    return rows;
  });

const newChat = (ctx: MutationCtx, project = projectId, fields: { botId?: Id<"bots"> } = {}) =>
  ctx.db.insert("conversations", { projectId: project, title: "Chat", updatedAt: 1, ...fields });
const message = (
  ctx: MutationCtx,
  conversationId: Id<"conversations">,
  fields: Partial<{ role: "user" | "assistant"; status: "processing" | "completed"; content: string; images: Id<"_storage">[]; replacedAt: number }> = {},
  project = projectId,
) => ctx.db.insert("messages", { projectId: project, conversationId, role: "user", content: "x", ...fields });
const task = (ctx: MutationCtx, messageId: Id<"messages">, taskId: string, summary = "") =>
  ctx.db.insert("agentTasks", {
    projectId, messageId, taskId, role: "worker", title: "Task", brief: "", ownedPaths: [],
    modelId: "m", model: "m", status: "done", steps: [], summary, updatedAt: 0,
  });
const question = (ctx: MutationCtx, conversationId: Id<"conversations">, messageId: Id<"messages">) =>
  ctx.db.insert("runQuestions", {
    projectId, conversationId, messageId, ownerId: ALICE, invocationId: "call", question: "Which one?",
    options: [], status: "expired", expiresAt: 0,
  });
const report = (ctx: MutationCtx, messageId: Id<"messages">, kind?: "review") =>
  ctx.db.insert("runReports", { projectId, messageId, kind, startedAt: 0 });
const promise = (ctx: MutationCtx, conversationId: Id<"conversations">, messageId: Id<"messages">, closed?: true) =>
  ctx.db.insert("chatWaits", {
    projectId, conversationId, messageId, ownerId: ALICE, target: { kind: "publish" }, until: 1, status: closed ? "stopped" : "waiting", closed,
  });
const picture = () =>
  t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["png"]));
    await ctx.db.insert("chatImages", { storageId, projectId, ownerId: ALICE });
    return storageId;
  });
const wait = (ctx: MutationCtx, conversationId: Id<"conversations">, position: number, images?: Id<"_storage">[]) =>
  ctx.db.insert("queuedMessages", { projectId, conversationId, content: "Later", position, version: 0, ...(images ? { images } : {}) });
/** Which of these pictures still exist, as a blob and as a row. */
const kept = (images: Id<"_storage">[]) =>
  t.run(async (ctx) => {
    const left: Id<"_storage">[] = [];
    for (const id of images) {
      const row = await ctx.db.query("chatImages").withIndex("by_storageId", (q) => q.eq("storageId", id)).unique();
      const blob = await ctx.db.system.get("_storage", id);
      expect(row === null).toBe(blob === null);
      if (blob) left.push(id);
    }
    return left;
  });

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers();
  t = setup();
  await t.run(async (ctx) => {
    projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 });
    chat = await newChat(ctx);
    other = await newChat(ctx);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("what is refused deletes nothing", () => {
  const untouched = async () => {
    await finish();
    expect(await count("messages")).toBe(1);
    expect(await t.run((ctx) => ctx.db.get("conversations", chat))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get("conversations", other))).not.toBeNull();
  };

  test("another user, also through a project of their own, and nobody", async () => {
    const theirs = await t.run(async (ctx) => {
      await message(ctx, chat);
      return await ctx.db.insert("projects", { name: "Bob's", ownerId: BOB, updatedAt: 1 });
    });
    await expect(remove([chat], BOB)).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(remove([chat], BOB, theirs)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(t.mutation(api.conversations.removeMany, { projectId, ids: [chat] })).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await untouched();
  });

  test("a running chat, with the others picked beside it", async () => {
    const running = await t.run((ctx) => message(ctx, chat, { role: "assistant", status: "processing" }));
    await expect(remove([other, chat])).rejects.toMatchObject(conflict);
    await untouched();
    // A run in another chat is in nobody's way.
    expect(await remove([other])).toBe(1);
    await t.run((ctx) => ctx.db.patch("messages", running, { status: "completed" }));
    expect(await remove()).toBe(1);
  });

  test("a bot's chat, with the others picked beside it", async () => {
    const botChat = await t.run(async (ctx) => {
      await message(ctx, chat);
      const botId = await ctx.db.insert("bots", {
        projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy", model: { modelId: "auto" }, toolNames: [],
        skillKeys: [], connectionIds: [], creditsPerRun: 1, creditsPerDay: 1, enabled: true, consecutiveFailures: 0, updatedAt: 1,
      });
      return await newChat(ctx, projectId, { botId });
    });
    await expect(remove([chat, botChat])).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    await untouched();
    expect(await t.run((ctx) => ctx.db.get("conversations", botChat))).not.toBeNull();
  });

  test("any chat during a pull from GitHub, which must see the runs made since it began", async () => {
    await t.run((ctx) => message(ctx, chat, { role: "assistant", status: "completed" }));
    const checkpointId = await t.mutation(api.githubSync.createPullCheckpoint, { internalKey, projectId, label: "Before pull" });
    await expect(remove()).rejects.toMatchObject(conflict);
    await untouched();
    // A pull that ends in any way gives way.
    await t.mutation(api.system.updateExportStatus, { internalKey, projectId, status: "failed" });
    expect(await remove()).toBe(1);
    await finish();
    expect(await t.run((ctx) => ctx.db.get("checkpoints", checkpointId))).not.toBeNull();
  });

  test("more than 200 at once", async () => {
    await t.run((ctx) => message(ctx, chat));
    await expect(remove(Array.from({ length: 201 }, () => chat))).rejects.toMatchObject({ data: { code: "LIMIT_EXCEEDED" } });
    await untouched();
  });
});

describe("a deleted chat", () => {
  test("is gone at once with what waits in it; the rest follows in batches, and only its own", async () => {
    const kept = await t.run(async (ctx) => {
      for (let i = 0; i < 2 * CASCADE_BATCH_SIZE + 5; i++) {
        const id = await message(ctx, chat, i % 2 ? { role: "assistant", status: "completed" } : i % 3 ? {} : { replacedAt: 1 });
        if (i % 50 === 1) {
          await task(ctx, id, "a");
          await task(ctx, id, "b");
          await question(ctx, chat, id);
          await report(ctx, id);
          await report(ctx, id, "review");
        }
      }
      await wait(ctx, chat, 1);
      // The same kinds of rows in another chat, and in another project.
      const reply = await message(ctx, other, { role: "assistant", status: "completed" });
      const elsewhere = await ctx.db.insert("projects", { name: "Second", ownerId: ALICE, updatedAt: 1 });
      return [
        reply, await message(ctx, other), await task(ctx, reply, "a"), await question(ctx, other, reply), await report(ctx, reply),
        await wait(ctx, other, 2), other, await message(ctx, await newChat(ctx, elsewhere), {}, elsewhere),
      ];
    });

    // Twice, and with one long gone: another tab may have been faster.
    const gone = await t.run(async (ctx) => {
      const id = await newChat(ctx);
      await ctx.db.delete("conversations", id);
      return id;
    });
    expect(await remove([chat, chat, gone])).toBe(1);
    expect(await t.run((ctx) => ctx.db.get("conversations", chat))).toBeNull();
    expect(await count("queuedMessages")).toBe(1);
    expect(await count("messages")).toBeGreaterThan(CASCADE_BATCH_SIZE);
    // Before the batches are done, too.
    expect(await as(ALICE).query(api.conversations.getById, { id: chat })).toBeNull();
    expect(await as(ALICE).query(api.conversations.getMessages, { conversationId: chat })).toEqual([]);
    expect(await as(ALICE).query(api.messageQueue.list, { conversationId: chat })).toEqual([]);

    await finish();
    expect(await count("messages")).toBe(3);
    expect(await count("agentTasks")).toBe(1);
    expect(await count("runQuestions")).toBe(1);
    expect(await count("runReports")).toBe(1);
    expect(await t.run(async (ctx) => await Promise.all(kept.map((id) => ctx.db.get(id))))).not.toContain(null);
    expect(await remove()).toBe(0);
  });

  test("takes its waits along, and lists none meanwhile", async () => {
    const kept = await t.run(async (ctx) => {
      const reply = await message(ctx, chat, { role: "assistant", status: "completed" });
      for (let i = 0; i < CASCADE_BATCH_SIZE; i++) await promise(ctx, chat, reply, true);
      await promise(ctx, chat, reply);
      return await promise(ctx, other, await message(ctx, other));
    });
    const list = () => as(ALICE).query(api.chatWaits.list, { conversationId: chat });
    expect(await list()).toHaveLength(1);
    await remove();
    expect(await list()).toEqual([]);
    await finish();
    expect(await t.run((ctx) => ctx.db.query("chatWaits").collect())).toMatchObject([{ _id: kept }]);
  });

  test("goes together with others", async () => {
    await t.run(async (ctx) => {
      for (const id of [chat, other]) for (let i = 0; i < CASCADE_BATCH_SIZE + 1; i++) await message(ctx, id);
    });
    expect(await remove([chat, other])).toBe(2);
    await finish();
    expect(await count("messages")).toBe(0);
    expect(await count("conversations")).toBe(0);
  });

  test("with replies and agents too large for one transaction still goes completely", async () => {
    const big = "x".repeat(900 * 1024);
    const reply = await t.run((ctx) => message(ctx, chat, { role: "assistant", status: "completed" }));
    for (let i = 0; i < 20; i++) {
      await t.run((ctx) => message(ctx, chat, { content: big }));
      await t.run((ctx) => task(ctx, reply, `${i}`, big));
    }
    await remove();
    await finish();
    expect(await count("messages")).toBe(0);
    expect(await count("agentTasks")).toBe(0);
  });

  test("keeps the credit ledger, the files and the checkpoints, which no longer name it and still restore", async () => {
    const fileId = await t.run((ctx) =>
      ctx.db.insert("files", { projectId, name: "index.html", type: "file", content: "v1", updatedAt: 1 }));
    const reply = await t.run((ctx) => message(ctx, chat, { role: "assistant", status: "completed" }));
    const otherReply = await t.run((ctx) => message(ctx, other, { role: "assistant", status: "completed" }));
    const snapshot = (messageId: Id<"messages">, label: string) =>
      t.mutation(api.system.createProjectCheckpoint, { internalKey, projectId, messageId, label });
    const checkpointId = await snapshot(reply, "My private request");
    await t.mutation(api.system.updateFile, { internalKey, projectId, fileId, content: "v2" });
    await snapshot(otherReply, "Another request");
    await t.run((ctx) => ctx.db.insert("creditLedger", {
      userId: ALICE, messageId: reply, source: "platform", model: "M", inputTokens: 1, outputTokens: 1, costUsd: 1, credits: 5, updatedAt: 1,
    }));

    await remove();
    await finish();

    expect(await t.run((ctx) => ctx.db.query("creditLedger").collect())).toMatchObject([{ messageId: reply, credits: 5 }]);
    const [newer, older] = await as(ALICE).query(api.checkpoints.list, { projectId });
    expect(newer).toMatchObject({ messageId: otherReply, label: "Another request" });
    expect(older).toMatchObject({ _id: checkpointId, label: DELETED_CHAT_LABEL });
    expect(older.messageId).toBeUndefined();
    expect(await as(ALICE).query(api.checkpoints.listChanges, { checkpointId })).toEqual([]);

    const content = () => t.run(async (ctx) => readFileContent(ctx, (await ctx.db.get("files", fileId))!));
    expect(await content()).toBe("v2");
    await as(ALICE).mutation(api.checkpoints.restore, { checkpointId });
    expect(await content()).toBe("v1");
  });
});

describe("the pictures of a deleted chat", () => {
  test("go, but for those another chat shows or is about to send", async () => {
    const [own, twice, waiting, shared, sharedReplaced, sharedWaiting, unsent] =
      await Promise.all(Array.from({ length: 7 }, picture));
    await t.run(async (ctx) => {
      await message(ctx, chat, { images: [own, twice, shared, sharedReplaced] });
      await message(ctx, chat, { images: [twice, sharedWaiting] });
      await wait(ctx, chat, 1, [waiting, twice, shared]);
      await message(ctx, other, { images: [shared] });
      await message(ctx, other, { images: [sharedReplaced], replacedAt: 1 });
      await wait(ctx, other, 2, [sharedWaiting]);
    });
    await remove();
    await finish();
    expect(await kept([own, twice, waiting, shared, sharedReplaced, sharedWaiting, unsent]))
      .toEqual([shared, sharedReplaced, sharedWaiting, unsent]);

    // The last chat that shows them takes them along.
    await remove([other]);
    await finish();
    expect(await kept([shared, sharedReplaced, sharedWaiting, unsent])).toEqual([unsent]);
  });

  test("stay for a chat many requests later, and all go when there are many", async () => {
    const shared = await picture();
    const own: Id<"_storage">[] = [];
    for (let i = 0; i < CASCADE_BATCH_SIZE + 10; i++) own.push(await picture());
    await t.run(async (ctx) => {
      await message(ctx, chat, { images: [shared] });
      for (let i = 0; i < own.length; i += 4) await message(ctx, chat, { images: own.slice(i, i + 4) });
      // More than a page of requests before the one that shows it.
      for (let i = 0; i < CASCADE_BATCH_SIZE + 10; i++) await message(ctx, other);
      await message(ctx, other, { images: [shared] });
    });
    await remove();
    await finish();
    expect(await kept([...own, shared])).toEqual([shared]);
  });

  test("a file made from one keeps its bytes", async () => {
    const storageId = await picture();
    await t.run(async (ctx) => {
      await message(ctx, chat, { images: [storageId] });
      await ctx.db.insert("files", { projectId, name: "logo.png", type: "file", storageId, updatedAt: 1 });
    });
    await remove();
    await finish();
    expect(await count("chatImages")).toBe(0);
    expect(await t.run((ctx) => ctx.db.system.get("_storage", storageId))).not.toBeNull();
  });
});
