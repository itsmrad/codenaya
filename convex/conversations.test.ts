// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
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

  test("getMessages returns the newest messages of a chat whose steps are over the read limit", async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const ids = await seedProject(t);
    const text = "x".repeat(2000);
    // 60 replies of about 290 KB: over the 16 MiB one query may read.
    for (let i = 0; i < 60; i++) {
      await t.run((ctx) => ctx.db.insert("messages", {
        ...ids, role: "assistant", status: "completed", content: `m${i}`,
        steps: Array.from({ length: 140 }, (_, step) => ({ id: `${step}`, kind: "thinking" as const, text, status: "done" as const, startedAt: 0 })),
      }));
    }
    const shown = contents(await t.withIdentity({ subject: ALICE }).query(api.conversations.getMessages, { conversationId: ids.conversationId }));
    expect(shown.length).toBeGreaterThan(30);
    expect(shown.at(-1)).toBe("m59");
    expect(shown[0]).toBe(`m${60 - shown.length}`);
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

describe("searching messages", () => {
  const setupSearch = async () => {
    const { t, alice, bob } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const say = (content: string, fields: Partial<Doc<"messages">> = {}) =>
      t.run((ctx) => ctx.db.insert("messages", { projectId, conversationId, role: "user", content, ...fields }));
    const addChat = (fields: Partial<Doc<"conversations">>) =>
      t.run((ctx) => ctx.db.insert("conversations", { projectId, title: "Other", updatedAt: 1, ...fields }));
    const search = (text: string) => alice.query(api.conversations.searchMessages, { projectId, text });
    return { t, alice, bob, projectId, conversationId, say, addChat, search };
  };

  test("finds a word in every own chat, archived ones too, and says where it is shown", async () => {
    const { conversationId, say, addChat, search } = await setupSearch();
    const reply = await say("Done", { role: "assistant" });
    const steer = await say("Make the header green", { steeredInto: reply });
    const archivedChat = await addChat({ title: "Old", archivedAt: 1 });
    const old = await say("The header is blue", { conversationId: archivedChat, role: "assistant" });
    await say("Something else");

    const hits = await search(" header ");
    expect(hits).toHaveLength(2);
    expect(hits).toContainEqual(expect.objectContaining({
      messageId: steer, shownIn: reply, conversationId, archived: false, role: "user", snippet: "Make the header green",
    }));
    expect(hits).toContainEqual(expect.objectContaining({
      messageId: old, shownIn: old, conversationId: archivedChat, title: "Old", archived: true, role: "assistant",
    }));
    expect(await search("  ")).toEqual([]);
  });

  test("leaves out bots' chats, deleted chats, replaced messages and other projects", async () => {
    const { t, projectId, say, addChat, search } = await setupSearch();
    const botId = await t.run((ctx) => ctx.db.insert("bots", {
      projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy", model: { modelId: "auto" }, toolNames: [],
      skillKeys: [], connectionIds: [], creditsPerRun: 1, creditsPerDay: 1, enabled: true, consecutiveFailures: 0, updatedAt: 1,
    }));
    await say("header", { conversationId: await addChat({ botId }) });
    const deleted = await addChat({});
    await say("header", { conversationId: deleted });
    await t.run((ctx) => ctx.db.delete("conversations", deleted));
    await say("header", { replacedAt: 1 });
    const other = await seedProject(t);
    await say("header", { projectId: other.projectId, conversationId: other.conversationId });

    expect(await search("header")).toEqual([]);
  });

  test("gives at most 20 results", async () => {
    const { say, search } = await setupSearch();
    for (let index = 0; index < 25; index += 1) await say(`header ${index}`);
    expect(await search("header")).toHaveLength(20);
  });

  test("another user, and nobody, is refused", async () => {
    const { t, bob, projectId, say } = await setupSearch();
    await say("header");
    const args = { projectId, text: "header" };
    await expect(bob.query(api.conversations.searchMessages, args)).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(t.query(api.conversations.searchMessages, args)).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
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

describe("conversations.listRecent", () => {
  type ProjectFields = Partial<{ ownerId: string; archivedAt: number; deletingAt: number }>;
  const addProject = (t: T, name: string, updatedAt: number, fields: ProjectFields = {}) =>
    t.run((ctx) => ctx.db.insert("projects", { name, ownerId: ALICE, updatedAt, ...fields }));
  const addChat = (t: T, projectId: Id<"projects">, title: string, updatedAt: number, botId?: Id<"bots">) =>
    t.run((ctx) => ctx.db.insert("conversations", { projectId, title, updatedAt, ...(botId ? { botId } : {}) }));
  const addRun = (t: T, projectId: Id<"projects">, conversationId: Id<"conversations">) =>
    t.run((ctx) =>
      ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "", status: "processing" }),
    );
  const addPaused = (t: T, projectId: Id<"projects">, conversationId: Id<"conversations">, paused?: string) =>
    t.run((ctx) => ctx.db.insert("queuedMessages", { projectId, conversationId, content: "next", position: 1, version: 0, paused }));
  const addApproval = (t: T, projectId: Id<"projects">, messageId: Id<"messages">, status: "pending" | "denied" = "pending") =>
    t.run(async (ctx) => {
      const project = (await ctx.db.get("projects", projectId))!;
      const userConnectionId = await ctx.db.insert("userConnections", {
        userId: project.ownerId, providerId: "github", label: "GitHub", authMode: "api_key", serverUrl: "https://example.com/mcp",
        status: "active", credentialRef: "ref", kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i",
        authTag: "a", maskedPreview: "****", scopes: [], createdAt: 1, updatedAt: 1,
      });
      const projectConnectionId = await ctx.db.insert("projectConnections", {
        projectId, userConnectionId, ownerId: project.ownerId, enabled: true, readOnly: false, providerScope: {}, writeApproved: true,
        createdAt: 1, updatedAt: 1,
      });
      await ctx.db.insert("mcpApprovals", {
        projectId, ownerId: ALICE, messageId, projectConnectionId, providerId: "github", toolName: "create_issue",
        argsPreview: "{}", status, createdAt: 1, expiresAt: 5_000,
      });
    });

  test("lists chats of several projects: those that need the owner, running ones, then the newest", async () => {
    const { t, alice } = setup();
    const shop = await addProject(t, "Shop", 10);
    const blog = await addProject(t, "Blog", 20);
    await addChat(t, shop, "Newest", 90);
    const running = await addChat(t, shop, "Running", 30);
    await addRun(t, shop, running);
    const paused = await addChat(t, blog, "Paused", 20);
    await addPaused(t, blog, paused, "You stopped the run.");
    const going = await addChat(t, blog, "Goes on by itself", 15);
    await addPaused(t, blog, going);
    const asks = await addChat(t, blog, "Asks", 10);
    await addApproval(t, blog, await addRun(t, blog, asks));

    const listed = await alice.query(api.conversations.listRecent, {});
    expect(listed.map(({ title }) => title)).toEqual(["Asks", "Paused", "Running", "Newest", "Goes on by itself"]);
    expect(listed[0]).toEqual({
      conversationId: asks, projectId: blog, title: "Asks", projectName: "Blog", updatedAt: 10,
      running: true, paused: false, approvalExpiresAt: 5_000,
    });
    expect(listed[4]).toMatchObject({ running: false, paused: false });
  });

  test("counts a question of the agent's own as one that needs the owner, until it is answered", async () => {
    const { t, alice, bob } = setup();
    // Older than the projects it reads, so only the question brings it in.
    const shop = await addProject(t, "Shop", 0);
    const asks = await addChat(t, shop, "Asks", 0);
    const messageId = await addRun(t, shop, asks);
    for (let n = 1; n <= 11; n++) await addChat(t, await addProject(t, `P${n}`, n), `Chat ${n}`, n);
    const question = await t.run((ctx) =>
      ctx.db.insert("runQuestions", {
        projectId: shop, conversationId: asks, messageId, ownerId: ALICE, invocationId: "one", question: "Which database?",
        options: [{ id: "sql", label: "Postgres" }], status: "pending", expiresAt: 5_000,
      }),
    );

    expect((await alice.query(api.conversations.listRecent, {}))[0]).toMatchObject({ title: "Asks", approvalExpiresAt: 5_000 });
    expect(await bob.query(api.conversations.listRecent, {})).toEqual([]);
    await t.run((ctx) => ctx.db.patch("runQuestions", question, { status: "answered" }));
    expect((await alice.query(api.conversations.listRecent, {})).map(({ title }) => title)).not.toContain("Asks");
  });

  test("another user sees nothing of them, and a signed-out caller is refused", async () => {
    const { t, alice, bob } = setup();
    const shop = await addProject(t, "Shop", 10);
    const chat = await addChat(t, shop, "Secret plan", 10);
    await addApproval(t, shop, await addRun(t, shop, chat));
    // A question can't bring in a project that isn't its owner's.
    const bobs = await addProject(t, "Bob's", 10, { ownerId: BOB });
    await addApproval(t, bobs, await addRun(t, bobs, await addChat(t, bobs, "Bob's chat", 10)));

    expect(await bob.query(api.conversations.listRecent, {})).toEqual([
      expect.objectContaining({ title: "Bob's chat", projectId: bobs }),
    ]);
    expect((await alice.query(api.conversations.listRecent, {})).map(({ title }) => title)).toEqual(["Secret plan"]);
    await expect(t.query(api.conversations.listRecent, {})).rejects.toThrow();
  });

  test("leaves out archived and deleting projects, bots', archived and untouched new chats", async () => {
    const { t, alice } = setup();
    for (const fields of [{ archivedAt: 1 }, { deletingAt: 1 }]) {
      const gone = await addProject(t, "Gone", 50, fields);
      await addApproval(t, gone, await addRun(t, gone, await addChat(t, gone, "Gone", 50)));
    }
    const shop = await addProject(t, "Shop", 10);
    const botId = await t.run((ctx) =>
      ctx.db.insert("bots", {
        projectId: shop, ownerId: ALICE, name: "Tidy", instructions: "Tidy", model: { modelId: "auto" }, toolNames: [],
        skillKeys: [], connectionIds: [], creditsPerRun: 1, creditsPerDay: 1, enabled: true, consecutiveFailures: 0, updatedAt: 1,
      }),
    );
    await addChat(t, shop, "Bot's chat", 40, botId);
    const putAway = await addChat(t, shop, "Put away", 35);
    await t.run((ctx) => ctx.db.patch("conversations", putAway, { archivedAt: 1 }));
    await addChat(t, shop, "New conversation", 30);
    const untitled = await addChat(t, shop, "New conversation", 20);
    await addRun(t, shop, untitled);
    const answered = await addChat(t, shop, "Answered", 5);
    await addApproval(t, shop, await addRun(t, shop, answered), "denied");

    expect((await alice.query(api.conversations.listRecent, {})).map((chat) => [chat.title, chat.approvalExpiresAt])).toEqual([
      ["New conversation", undefined],
      ["Answered", undefined],
    ]);
  });

  test("reads a bounded number of projects and chats, and still finds a question in an older project", async () => {
    const { t, alice } = setup();
    for (let n = 1; n <= 12; n++) await addChat(t, await addProject(t, `P${n}`, n), `Chat ${n}`, n);
    // By last update, not by creation: the oldest chat was used last.
    const busy = await addProject(t, "Busy", 100);
    await addChat(t, busy, "Picked up again", 200);
    for (let n = 1; n <= 7; n++) await addChat(t, busy, `Busy ${n}`, 100 + n);
    expect((await alice.query(api.conversations.listRecent, {})).map(({ title }) => title)).toEqual([
      "Picked up again", "Busy 7", "Busy 6", "Busy 5", "Busy 4", "Busy 3",
    ]);

    const oldest = await addProject(t, "Oldest", 0);
    await addApproval(t, oldest, await addRun(t, oldest, await addChat(t, oldest, "Asks", 0)));
    expect((await alice.query(api.conversations.listRecent, {}))[0]).toMatchObject({ title: "Asks", projectName: "Oldest" });
  });
});

describe("conversations.setFreshStart", () => {
  const add = (t: T, ids: { projectId: Id<"projects">; conversationId: Id<"conversations"> }, status: "completed" | "processing") =>
    t.run((ctx) => ctx.db.insert("messages", { ...ids, role: "assistant", content: "Done", status }));
  const startsAt = async (t: T, id: Id<"conversations">) => (await t.run((ctx) => ctx.db.get("conversations", id)))!.contextStartsAt;

  test("cuts right after the last message, and gives the whole chat back", async () => {
    const { t, alice } = setup();
    const ids = await seedProject(t);
    await alice.mutation(api.conversations.setFreshStart, { id: ids.conversationId, fresh: true });
    expect(await startsAt(t, ids.conversationId)).toBeUndefined();

    const last = await add(t, ids, "completed");
    await alice.mutation(api.conversations.setFreshStart, { id: ids.conversationId, fresh: true });
    const cut = (await startsAt(t, ids.conversationId))!;
    expect(cut).toBeGreaterThan((await t.run((ctx) => ctx.db.get("messages", last)))!._creationTime);

    await alice.mutation(api.conversations.setFreshStart, { id: ids.conversationId, fresh: false });
    expect(await startsAt(t, ids.conversationId)).toBeUndefined();
  });

  test("refuses another user, and a chat with a run going", async () => {
    const { t, alice, bob } = setup();
    const ids = await seedProject(t);
    await add(t, ids, "processing");
    const args = { id: ids.conversationId, fresh: true };
    await expect(bob.mutation(api.conversations.setFreshStart, args)).rejects.toThrow("Unauthorized");
    await expect(alice.mutation(api.conversations.setFreshStart, args)).rejects.toThrow("Stop the running agent");
    expect(await startsAt(t, ids.conversationId)).toBeUndefined();
  });
});
