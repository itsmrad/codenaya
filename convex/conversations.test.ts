// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const ALICE = "user_alice";
const BOB = "user_bob";

function setup() {
  const t = convexTest(schema, modules);
  return {
    t,
    alice: t.withIdentity({ subject: ALICE }),
    bob: t.withIdentity({ subject: BOB }),
  };
}

type T = ReturnType<typeof convexTest>;

async function seedProject(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const projectId = await ctx.db.insert("projects", {
      name: "Todo app",
      ownerId: ALICE,
      updatedAt: now,
    });
    const conversationId = await ctx.db.insert("conversations", {
      projectId,
      title: "Chat",
      updatedAt: now,
    });
    return { projectId, conversationId };
  });
}

describe("conversations.getActiveRun", () => {
  test("returns null when no run is in flight", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("messages", {
        conversationId,
        projectId,
        role: "assistant",
        content: "Done",
        status: "completed",
      });
    });

    expect(await alice.query(api.conversations.getActiveRun, { projectId })).toBeNull();
  });

  test("returns the processing message's steps", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const step = {
      id: "call_1",
      kind: "tool" as const,
      tool: "createFiles",
      targets: ["package.json"],
      status: "running" as const,
      startedAt: Date.now(),
    };
    const messageId = await t.run((ctx) =>
      ctx.db.insert("messages", {
        conversationId,
        projectId,
        role: "assistant",
        content: "",
        status: "processing",
        steps: [step],
      }),
    );

    expect(await alice.query(api.conversations.getActiveRun, { projectId })).toEqual({
      messageId,
      steps: [step],
      firstBuild: false,
    });
  });
});

describe("a running reply's steps (runLive)", () => {
  test("reach getActiveRun only, until the ending moves them to the thread at once", async () => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const key = { internalKey: "key" };
    const thread = () => alice.query(api.conversations.getMessages, { conversationId });
    const state = () => alice.query(api.conversations.getRunState, { projectId });
    const activeRun = () => alice.query(api.conversations.getActiveRun, { projectId });
    expect(await state()).toEqual({ isRunning: false, byBot: false, firstBuild: false });

    const messageId = await t.mutation(api.system.createMessage, {
      ...key, conversationId, projectId, role: "assistant", content: "", status: "processing",
    });
    const before = await thread();
    expect(await state()).toEqual({ isRunning: true, byBot: false, firstBuild: false });
    expect(await activeRun()).toEqual({ messageId, steps: [], firstBuild: false });

    const step = { id: "check", kind: "tool" as const, tool: "checkBuild", status: "done" as const, startedAt: 1, endedAt: 2 };
    await t.mutation(api.system.upsertMessageSteps, { ...key, messageId, steps: [step] });
    // Unchanged results are not sent again, so a step costs only the live query.
    expect(await thread()).toEqual(before);
    expect(await state()).toEqual({ isRunning: true, byBot: false, firstBuild: false });
    const botId = await t.run((ctx) => ctx.db.insert("bots", {
      projectId, ownerId: "user_alice", name: "Tidy", instructions: "Tidy up", model: { modelId: "m" }, toolNames: [], skillKeys: [],
      connectionIds: [], creditsPerRun: 5, creditsPerDay: 50, enabled: true, consecutiveFailures: 0, updatedAt: 1,
    }));
    await t.run((ctx) => ctx.db.patch("conversations", conversationId, { botId }));
    expect(await state()).toMatchObject({ isRunning: true, byBot: true });
    expect(await activeRun()).toEqual({ messageId, steps: [step], firstBuild: false });

    await t.mutation(api.system.updateMessageContent, { ...key, messageId, content: "Built" });
    expect(await thread()).toMatchObject([{ _id: messageId, status: "completed", steps: [step] }]);
    expect(await activeRun()).toBeNull();
    expect(await state()).toEqual({ isRunning: false, byBot: false, firstBuild: false });
    vi.unstubAllEnvs();
  });

  test("the queries need a signed-in user", async () => {
    const { t } = setup();
    const { projectId } = await seedProject(t);
    await expect(t.query(api.conversations.getActiveRun, { projectId })).rejects.toThrow();
    await expect(t.query(api.conversations.getRunState, { projectId })).rejects.toThrow();
  });
});

describe("first build (#338)", () => {
  const INTERNAL_KEY = "test-internal-key";
  const key = { internalKey: INTERNAL_KEY };

  const seededProject = async (t: T) => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
    return await t.mutation(api.system.createProjectWithConversation, {
      ...key,
      projectName: "p",
      conversationTitle: "New",
      ownerId: ALICE,
      source: "template",
      firstBuildPending: true,
    });
  };

  const startRun = (t: T, ids: { projectId: Id<"projects">; conversationId: Id<"conversations"> }) =>
    t.mutation(api.system.createMessage, {
      ...key,
      ...ids,
      role: "assistant",
      content: "",
      status: "processing",
    });

  // Each ends its message completed through updateMessageContent, with no
  // files written: a failed dispatch, a rejected key, a plan or a Q&A reply.
  test.each([
    ["a failed dispatch", {}],
    ["a rejected key", {}],
    ["a plan reply", { mode: "plan" as const }],
  ])("stays a first build after %s, until a run writes files", async (_, fields) => {
    const { t, alice } = setup();
    const ids = await seededProject(t);

    const first = await startRun(t, ids);
    await t.run((ctx) => ctx.db.patch(first, fields));
    await t.mutation(api.system.updateMessageContent, { ...key, messageId: first, content: "Not built" });

    const retry = await startRun(t, ids);
    expect(
      await alice.query(api.conversations.getActiveRun, { projectId: ids.projectId }),
    ).toMatchObject({ firstBuild: true });

    await t.mutation(api.projects.completeFirstBuild, { ...key, projectId: ids.projectId });
    await t.mutation(api.system.updateMessageContent, { ...key, messageId: retry, content: "Built" });

    await startRun(t, ids);
    expect(
      await alice.query(api.conversations.getActiveRun, { projectId: ids.projectId }),
    ).toMatchObject({ firstBuild: false });
  });

  test("a project created without the flag is never flagged", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    await t.run((ctx) =>
      ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", status: "processing" }),
    );

    expect(await alice.query(api.conversations.getActiveRun, { projectId })).toMatchObject({
      firstBuild: false,
    });
  });

  test("only the run that ends the first build is marked for the ship card (#341)", async () => {
    const { t } = setup();
    const ids = await seededProject(t);

    expect(await t.mutation(api.projects.completeFirstBuild, { ...key, projectId: ids.projectId })).toBe(true);
    expect(await t.mutation(api.projects.completeFirstBuild, { ...key, projectId: ids.projectId })).toBe(false);

    const run = await startRun(t, ids);
    await t.mutation(api.system.updateMessageContent, { ...key, messageId: run, content: "Built", firstBuild: true });
    expect(await t.run((ctx) => ctx.db.get("messages", run))).toMatchObject({ firstBuild: true });
  });

  test("completeFirstBuild needs the internal key", async () => {
    const { t } = setup();
    const { projectId } = await seededProject(t);

    await expect(
      t.mutation(api.projects.completeFirstBuild, { internalKey: "nope", projectId }),
    ).rejects.toThrow("Invalid internal key");
  });
});

describe("conversations.getByProject", () => {
  test("lists the user's chats newest first, without bot conversations, however many there are", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const newer = await t.run(async (ctx) => {
      const id = await ctx.db.insert("conversations", { projectId, title: "Newer", updatedAt: 1 });
      const botId = await ctx.db.insert("bots", {
        projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy", model: { modelId: "auto" }, toolNames: [],
        skillKeys: [], connectionIds: [], creditsPerRun: 1, creditsPerDay: 1, enabled: true, consecutiveFailures: 0, updatedAt: 1,
      });
      // More than one page of them, all newer than the chats.
      for (let i = 0; i < 201; i++) await ctx.db.insert("conversations", { projectId, title: "Bot", updatedAt: 1, botId });
      return id;
    });

    const listed = await alice.query(api.conversations.getByProject, { projectId });
    expect(listed.map((conversation) => conversation._id)).toEqual([newer, conversationId]);
  });
});

describe("replaced messages", () => {
  /** `count` messages, user and assistant in turn, named m0, m1, …; those in `replaced` have been replaced. */
  const seedThread = async (t: T, count: number, replaced: number[] = []) => {
    const ids = await seedProject(t);
    const messageIds = await t.run(async (ctx) => {
      const inserted: Id<"messages">[] = [];
      for (let i = 0; i < count; i++) {
        inserted.push(await ctx.db.insert("messages", {
          ...ids, role: i % 2 ? "assistant" : "user", content: `m${i}`, ...(replaced.includes(i) ? { replacedAt: 1 } : {}),
        }));
      }
      return inserted;
    });
    return { ...ids, messageIds };
  };
  const contents = (messages: { content: string }[]) => messages.map(({ content }) => content);

  test("getMessages returns the newest 500 rows that were never replaced, oldest first", async () => {
    const { t, alice } = setup();
    const { conversationId } = await seedThread(t, 503);
    const all = Array.from({ length: 503 }, (_, i) => `m${i}`);
    expect(contents(await alice.query(api.conversations.getMessages, { conversationId }))).toEqual(all.slice(-500));
  });

  test("getMessages skips replaced rows and keeps an added message before its reply", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId, messageIds } = await seedThread(t, 6, [2, 3]);
    await t.run(async (ctx) => {
      const added = { conversationId, projectId, role: "user" as const };
      await ctx.db.insert("messages", { ...added, content: "added", steeredInto: messageIds[5] });
      await ctx.db.insert("messages", { ...added, content: "added, replaced", steeredInto: messageIds[3], replacedAt: 1 });
    });
    expect(contents(await alice.query(api.conversations.getMessages, { conversationId })))
      .toEqual(["m0", "m1", "m4", "added", "m5"]);
  });

  test("olderRequests returns at most 50 of the user's own requests before a time, oldest first", async () => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
    const { t } = setup();
    const { conversationId, messageIds } = await seedThread(t, 110, [106]);
    const before = (await t.run((ctx) => ctx.db.get("messages", messageIds[108])))!._creationTime;
    const older = (internalKey: string) => t.query(api.conversations.olderRequests, { internalKey, conversationId, before });

    // m108 is the first one not older, m106 was replaced.
    const requests = Array.from({ length: 53 }, (_, i) => `m${i * 2}`);
    expect(contents(await older("key"))).toEqual(requests.slice(-50));
    await expect(older("wrong")).rejects.toThrow("Invalid internal key");
  });
});

describe("ownership (#354)", () => {
  test("every function refuses another user with FORBIDDEN", async () => {
    const { t, bob } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const forbidden = { data: { code: "FORBIDDEN" } };

    await expect(
      bob.mutation(api.conversations.create, { projectId, title: "Mine now" }),
    ).rejects.toMatchObject(forbidden);
    await expect(
      bob.query(api.conversations.getById, { id: conversationId }),
    ).rejects.toMatchObject(forbidden);
    await expect(
      bob.query(api.conversations.getByProject, { projectId }),
    ).rejects.toMatchObject(forbidden);
    await expect(
      bob.query(api.conversations.getMessages, { conversationId }),
    ).rejects.toMatchObject(forbidden);
    await expect(
      bob.query(api.conversations.getActiveRun, { projectId }),
    ).rejects.toMatchObject(forbidden);
    await expect(
      bob.query(api.conversations.getRunState, { projectId }),
    ).rejects.toMatchObject(forbidden);
  });

  test("a deleted conversation reads as null or empty, so another tab that shows it goes on", async () => {
    const { t, alice } = setup();
    const { conversationId } = await seedProject(t);
    await t.run((ctx) => ctx.db.delete("conversations", conversationId));

    expect(await alice.query(api.conversations.getById, { id: conversationId })).toBeNull();
    expect(await alice.query(api.conversations.getMessages, { conversationId })).toEqual([]);
    expect(await alice.query(api.messageQueue.list, { conversationId })).toEqual([]);
    await expect(t.query(api.conversations.getById, { id: conversationId })).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  });
});

describe("tidying chats", () => {
  const setupChats = async () => {
    const { t, alice, bob } = setup();
    const { projectId, conversationId: older } = await seedProject(t);
    const { newer, botChat } = await t.run(async (ctx) => {
      const newer = await ctx.db.insert("conversations", { projectId, title: "Newer", updatedAt: 1 });
      const botId = await ctx.db.insert("bots", {
        projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy", model: { modelId: "auto" }, toolNames: [],
        skillKeys: [], connectionIds: [], creditsPerRun: 1, creditsPerDay: 1, enabled: true, consecutiveFailures: 0, updatedAt: 1,
      });
      return { newer, botChat: await ctx.db.insert("conversations", { projectId, title: "Bot", updatedAt: 1, botId, archivedAt: 1 }) };
    });
    const get = (id: Id<"conversations">) => t.run((ctx) => ctx.db.get("conversations", id));
    const listed = async () => (await alice.query(api.conversations.getByProject, { projectId })).map(({ _id }) => _id);
    const archived = async () => (await alice.query(api.conversations.listArchived, { projectId })).map(({ _id }) => _id);
    return { t, alice, bob, projectId, older, newer, botChat, get, listed, archived };
  };

  test("rename trims the name, and refuses none or a long one", async () => {
    const { alice, older, get } = await setupChats();
    const before = (await get(older))!;
    const rename = (title: string) => alice.mutation(api.conversations.rename, { id: older, title });
    await rename("  Header colour ");
    expect(await get(older)).toEqual({ ...before, title: "Header colour" });
    for (const title of ["  ", "x".repeat(101)]) {
      await expect(rename(title)).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    }
    await rename("x".repeat(100));
  });

  test("a pin is only a mark: the newest chat stays first, because it opens by default", async () => {
    const { alice, older, newer, get, listed } = await setupChats();
    await alice.mutation(api.conversations.setPinned, { id: older, pinned: true });
    expect((await get(older))?.pinnedAt).toBeTypeOf("number");
    expect(await listed()).toEqual([newer, older]);
    await alice.mutation(api.conversations.setPinned, { id: older, pinned: false });
    expect(await get(older)).not.toHaveProperty("pinnedAt");
  });

  test("an archived chat is listed apart, the last one first, still opens, and comes back", async () => {
    vi.useFakeTimers();
    const { alice, older, newer, listed, archived } = await setupChats();
    const set = (id: Id<"conversations">, value: boolean) => alice.mutation(api.conversations.setArchived, { id, archived: value });
    await set(newer, true);
    vi.advanceTimersByTime(1000);
    await set(older, true);
    expect(await listed()).toEqual([]);
    // Without the bot's chat.
    expect(await archived()).toEqual([older, newer]);
    expect(await alice.query(api.conversations.getById, { id: newer })).toMatchObject({ _id: newer });
    await set(newer, false);
    expect(await listed()).toEqual([newer]);
    expect(await archived()).toEqual([older]);
    vi.useRealTimers();
  });

  test("a running chat is not archived, but can be renamed, pinned and taken back", async () => {
    const { t, alice, projectId, older, newer, listed } = await setupChats();
    await t.run((ctx) => ctx.db.insert("messages", { conversationId: older, projectId, role: "assistant", content: "", status: "processing" }));
    await expect(alice.mutation(api.conversations.setArchived, { id: older, archived: true })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
    await alice.mutation(api.conversations.setArchived, { id: newer, archived: true });
    await alice.mutation(api.conversations.setArchived, { id: older, archived: false });
    await alice.mutation(api.conversations.rename, { id: older, title: "Going" });
    await alice.mutation(api.conversations.setPinned, { id: older, pinned: true });
    expect(await listed()).toEqual([older]);
  });

  test("another user, a bot's chat and a deleted chat are refused", async () => {
    const { t, alice, bob, projectId, older, botChat, get } = await setupChats();
    const calls = (as: typeof alice, id: Id<"conversations">) => [
      () => as.mutation(api.conversations.rename, { id, title: "Mine now" }),
      () => as.mutation(api.conversations.setPinned, { id, pinned: true }),
      () => as.mutation(api.conversations.setArchived, { id, archived: true }),
    ];
    const [mine, bots] = [await get(older), await get(botChat)];
    for (const call of calls(bob, older)) await expect(call()).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    for (const call of calls(alice, botChat)) await expect(call()).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    await expect(bob.query(api.conversations.listArchived, { projectId })).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    expect([await get(older), await get(botChat)]).toEqual([mine, bots]);
    await t.run((ctx) => ctx.db.delete("conversations", older));
    for (const call of calls(alice, older)) await expect(call()).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});

describe("explicit message modes", () => {
  test("plan and swarm replies keep their mode for the chat", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
    const create = (mode?: "plan" | "swarm") =>
      t.mutation(api.system.createMessage, {
        internalKey: "ik",
        conversationId,
        projectId,
        role: "assistant",
        content: "",
        status: "processing",
        ...(mode ? { mode } : {}),
      });

    const plan = await create("plan");
    const swarm = await create("swarm");
    const build = await create();

    const messages = await alice.query(api.conversations.getMessages, { conversationId });
    expect(messages.find((m) => m._id === plan)?.mode).toBe("plan");
    expect(messages.find((m) => m._id === swarm)?.mode).toBe("swarm");
    expect(messages.find((m) => m._id === build)).not.toHaveProperty("mode");
  });
});
