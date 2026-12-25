// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { MAX_QUEUED_MESSAGES, QUEUE_FULL_ERROR } from "../src/features/conversations/message-queue";
import { currentUsage } from "../src/features/billing/credits";
import { IMPORT_DISPATCH_FAILED } from "../src/features/projects/constants";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { deleteProjectBatch } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const OWNER = "user_owner";
const runModel = { modelId: "m", label: "M" };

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
  t.mutation(api.messageQueue.send, { internalKey, ownerId: OWNER, conversationId: chatId, content, runModel, ...more });
const startRun = async (content = "First") => {
  const sent = await send(content);
  if (sent.state !== "started") throw new Error(sent.state);
  return sent.messageId;
};
const wait = async (content: string, more: SendArgs = {}) => {
  const sent = await send(content, more);
  if (sent.state !== "queued") throw new Error(sent.state);
  return sent.queuedId;
};
const list = (conversationId = chatId) => owner().query(api.messageQueue.list, { conversationId });
const texts = async (conversationId = chatId) => (await list(conversationId)).map(({ content }) => content);
const pauses = async () => (await list()).map(({ paused }) => paused);
const end = (messageId: Id<"messages">, fields: object = {}) =>
  t.mutation(api.system.updateMessageContent, { internalKey, messageId, content: "Done.", ...fields });
const next = () => t.query(api.messageQueue.next, { internalKey, projectId });
/** What the server does with the row it read. */
const start = (row: Doc<"queuedMessages">, asked = false) =>
  send(row.content, { conversationId: row.conversationId, queued: { id: row._id, version: row.version, asked } });
const messages = () => t.run((ctx) => ctx.db.query("messages").collect());
const processing = async () => (await messages()).filter(({ status }) => status === "processing");

describe("sending", () => {
  test("starts at once when nothing runs, and asks nothing of the queue", async () => {
    expect(await send("Hi", { runModel: undefined })).toEqual({ state: "idle" });
    expect(await messages()).toEqual([]);
    const messageId = await startRun("Hi");
    expect(await messages()).toMatchObject([
      { role: "user", content: "Hi" }, { _id: messageId, role: "assistant", status: "processing", runModel },
    ]);
  });

  test("waits during a person's run, also one in another chat, and that run lives on", async () => {
    const running = await startRun();
    await wait("Same chat");
    await wait("Other chat", { conversationId: otherChatId, runModel: undefined });
    expect(await texts()).toEqual(["Same chat"]);
    expect(await texts(otherChatId)).toEqual(["Other chat"]);
    expect((await processing()).map(({ _id }) => _id)).toEqual([running]);
  });

  test("of two sends at once, one starts and one waits", async () => {
    const states = (await Promise.all([send("A"), send("B")])).map(({ state }) => state);
    expect(states.sort()).toEqual(["queued", "started"]);
    expect(await processing()).toHaveLength(1);
  });

  test("takes an archived chat back when it starts or waits, not when it is only asked or full", async () => {
    const archive = () => t.run((ctx) => ctx.db.patch("conversations", chatId, { archivedAt: 5 }));
    const archivedAt = async () => (await t.run((ctx) => ctx.db.get("conversations", chatId)))!.archivedAt;
    await archive();
    await send("Hi", { runModel: undefined });
    expect(await archivedAt()).toBe(5);
    const running = await startRun();
    expect(await archivedAt()).toBeUndefined();

    await archive();
    await wait("Later");
    expect(await archivedAt()).toBeUndefined();
    for (let i = 1; i < MAX_QUEUED_MESSAGES; i++) await wait(`${i}`);
    await archive();
    expect(await send("One too many")).toEqual({ state: "full" });
    expect(await archivedAt()).toBe(5);

    // A waiting message whose turn it is does so too, also when it has to wait again.
    const row = (await next())!;
    await start(row);
    expect(await archivedAt()).toBeUndefined();
    await archive();
    await end(running);
    await start(row);
    expect(await archivedAt()).toBeUndefined();
  });

  test("stops at the cap", async () => {
    await startRun();
    for (let i = 0; i < MAX_QUEUED_MESSAGES; i++) await wait(`${i}`);
    expect(await send("One too many")).toEqual({ state: "full" });
    expect(await texts()).toHaveLength(MAX_QUEUED_MESSAGES);
    expect(QUEUE_FULL_ERROR).toContain(String(MAX_QUEUED_MESSAGES));
  });

  test("refuses another user, a project being deleted, and someone else's picture", async () => {
    await expect(send("Hi", { ownerId: "user_stranger" })).rejects.toThrow("Unauthorized");
    const image = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      await ctx.db.insert("chatImages", { storageId, projectId, ownerId: "user_stranger" });
      return storageId;
    });
    await startRun();
    await expect(send("Hi", { images: [image] })).rejects.toThrow("Image not found");
    await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1 }));
    await expect(send("Hi")).rejects.toThrow("Project not found");
    expect(await t.run((ctx) => ctx.db.query("queuedMessages").collect())).toEqual([]);
  });
});

describe("the next one", () => {
  test("a double ending starts one run, in order", async () => {
    const running = await startRun();
    await wait("Second");
    await wait("Third");
    expect(await end(running)).toBe(true);
    expect(await end(running)).toBe(true);
    const row = (await next())!;
    const started = await Promise.all([start(row), start(row)]);
    expect(started.map(({ state }) => state).sort()).toEqual(["gone", "started"]);
    // A repeat that reads again finds the project busy and leaves the third where it is.
    expect(await start((await next())!)).toMatchObject({ state: "queued" });
    expect((await messages()).filter(({ role }) => role === "user").map(({ content }) => content)).toEqual(["First", "Second"]);
    expect(await texts()).toEqual(["Third"]);
    expect(await processing()).toHaveLength(1);
  });

  test("an edit, a move or a removal between its read and its start wins", async () => {
    const running = await startRun();
    const id = await wait("Second");
    await end(running);
    const read = (await next())!;
    await owner().mutation(api.messageQueue.update, { id, content: "Second, changed" });
    expect(await start(read)).toEqual({ state: "gone" });
    await owner().mutation(api.messageQueue.remove, { id });
    expect(await start({ ...read, version: 1 })).toEqual({ state: "gone" });
    expect(await processing()).toEqual([]);
  });

  test("keeps its pictures, elements, mode and model while it waits", async () => {
    const image = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      await ctx.db.insert("chatImages", { storageId, projectId, ownerId: OWNER });
      return storageId;
    });
    const elements = [{ tag: "h1", text: "Hello", domPath: "h1", outerHTML: "<h1>" }];
    const running = await startRun();
    await wait("With all", { images: [image], elements, mode: "plan", model: { modelId: "auto" }, source: "fix" });
    expect(await list()).toMatchObject([{ imageCount: 1, elementCount: 1, mode: "plan" }]);
    await end(running);
    const row = (await next())!;
    expect(row).toMatchObject({ images: [image], elements, mode: "plan", model: { modelId: "auto" }, source: "fix", ownerId: OWNER });
    await send(row.content, { images: row.images, elements, mode: "plan", queued: { id: row._id, version: 0, asked: false } });
    expect((await messages()).slice(-2)).toMatchObject([{ images: [image], elements }, { mode: "plan" }]);
    expect(await t.run((ctx) => ctx.storage.getUrl(image))).not.toBeNull();
  });
});

describe("during an import", () => {
  const REASON = "That branch is gone from octocat/hello. Pick another branch and import again.";
  const importStatus = (status: "completed" | "failed", error?: string) =>
    t.mutation(api.system.updateImportStatus, { internalKey, projectId, status, error });
  const later = async () => {
    vi.advanceTimersByTime(90_000);
    await t.finishInProgressScheduledFunctions();
  };
  beforeEach(() => t.run((ctx) => ctx.db.patch("projects", projectId, { importStatus: "importing" })));

  test("a message waits like during a run, and starts nothing", async () => {
    await wait("First", { runModel: undefined });
    await wait("Second", { steer: true });
    expect(await list()).toMatchObject([{ content: "First", steer: false }, { content: "Second", steer: false }]);
    // Neither by its turn nor by "Send now".
    await t.mutation(api.messageQueue.pause, { internalKey, projectId });
    const [row] = await t.run((ctx) => ctx.db.query("queuedMessages").collect());
    expect(await start(row, true)).toEqual({ state: "queued", queuedId: row._id });
    expect(await pauses()).toEqual([undefined, expect.any(String)]);
    expect(await start((await next())!)).toMatchObject({ state: "queued" });
    expect(await messages()).toEqual([]);
  });

  test("an import that was lost hours ago holds nothing back", async () => {
    await wait("First");
    vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000);
    expect(await start((await next())!)).toMatchObject({ state: "started" });
  });

  test("keeps the cap, and refuses another user", async () => {
    for (let i = 0; i < MAX_QUEUED_MESSAGES; i++) await wait(`${i}`);
    expect(await send("One too many")).toEqual({ state: "full" });
    await expect(send("Hi", { ownerId: "user_stranger" })).rejects.toThrow("Unauthorized");
    expect(await texts()).toHaveLength(MAX_QUEUED_MESSAGES);
  });

  test("what waits can start once it is done", async () => {
    await wait("First");
    await importStatus("completed");
    expect(await start((await next())!)).toMatchObject({ state: "started" });
    expect(await texts()).toEqual([]);
    await later();
    expect(await processing()).toHaveLength(1);
  });

  test("pauses in view when nothing starts it after the import", async () => {
    await wait("First");
    await importStatus("completed");
    expect(await pauses()).toEqual([undefined]);
    await later();
    expect(await pauses()).toEqual([expect.stringContaining("couldn't be started")]);
  });

  test.each([
    ["with its reason", () => importStatus("failed", REASON), `The import failed. ${REASON}`],
    ["without a reason for the user", () => importStatus("failed"), "The import failed."],
    ["with a reason too long for the list", () => importStatus("failed", "x".repeat(300)), "The import failed."],
    ["because it was never dispatched", () => t.mutation(api.projects.settleImportDispatch, { internalKey, projectId }), `The import failed. ${IMPORT_DISPATCH_FAILED}`],
    ["because nothing started it", () => t.mutation(internal.projects.failUnstartedImport, { projectId }), `The import failed. ${IMPORT_DISPATCH_FAILED}`],
  ])("a failed import keeps it, paused, %s", async (_name, fail, reason) => {
    await wait("First");
    await fail();
    expect(await list()).toMatchObject([{ content: "First", paused: reason }]);
    expect(await next()).toBeNull();
    // The project can still be used: it starts when its owner asks.
    const [row] = await t.run((ctx) => ctx.db.query("queuedMessages").collect());
    expect(await start(row, true)).toMatchObject({ state: "started" });
  });
});

describe("pausing", () => {
  test.each([
    ["a stop", (id: Id<"messages">) => t.mutation(api.system.updateMessageStatus, { internalKey, messageId: id, status: "cancelled" }), "You stopped"],
    ["a stop just after the end", async (id: Id<"messages">) => {
      await end(id);
      await t.mutation(api.system.updateMessageStatus, { internalKey, messageId: id, status: "cancelled" });
    }, "You stopped"],
    ["a stop that finds no run", async (id: Id<"messages">) => {
      await end(id);
      await t.mutation(api.messageQueue.pause, { internalKey, projectId });
    }, "You stopped"],
    ["a failed or refused run", (id: Id<"messages">) => end(id, { outcome: "error" }), "problem"],
    ["a stuck run", (id: Id<"messages">) => end(id, { stuck: { reason: "repeated-error" } }), "problem"],
    ["a run out of credits", (id: Id<"messages">) => end(id, { stoppedByLimit: true }), "limit"],
    ["a run at its step limit", (id: Id<"messages">) => end(id, { ending: "step_limit" }), "limit"],
    ["a run at its step limit whose build nobody could check",
      (id: Id<"messages">) => end(id, { outcome: "error", buildUnchecked: true, ending: "step_limit" }), "limit"],
  ])("%s keeps everything and starts nothing", async (_name, finish, words) => {
    const running = await startRun();
    await wait("Second");
    await wait("Third");
    await finish(running);
    expect(await pauses()).toEqual([expect.stringContaining(words), expect.stringContaining(words)]);
    expect(await next()).toBeNull();
    // Nor does a repeated step of the ended run.
    expect(await end(running)).toBe(false);
  });

  test("a build nobody could check goes on", async () => {
    const running = await startRun();
    await wait("Second");
    expect(await end(running, { outcome: "error", buildUnchecked: true })).toBe(true);
    expect(await pauses()).toEqual([undefined]);
  });

  test.each([
    ["a cut-off answer", { ending: "cut_off" }],
    ["a build nobody could check", { outcome: "error", buildUnchecked: true, ending: "build_unverified" }],
  ] as const)("the ending of %s holds nothing by itself", async (_name, fields) => {
    const running = await startRun();
    await wait("Second");
    expect(await end(running, fields)).toBe(true);
    expect(await pauses()).toEqual([undefined]);
  });

  test("a lost run pauses too", async () => {
    await startRun();
    await wait("Second");
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
    await t.mutation(internal.maintenance.failLostMessageRuns, {});
    expect(await pauses()).toEqual([expect.stringContaining("problem")]);
  });

  test("a message sent after the pause waits for its own run, the paused one stays", async () => {
    await t.mutation(api.system.updateMessageStatus, { internalKey, messageId: await pausedAfterStop(), status: "cancelled" });
    const running = await startRun("New");
    await wait("After new");
    await end(running);
    expect((await next())!.content).toBe("After new");
    expect(await pauses()).toEqual([expect.any(String), undefined]);
  });

  test("Send now starts a paused one, or lets it wait again during a run", async () => {
    await pausedAfterStop();
    const [row] = await t.run((ctx) => ctx.db.query("queuedMessages").collect());
    expect(await start(row)).toEqual({ state: "gone" });
    const running = await startRun("Other");
    expect(await start(row, true)).toMatchObject({ state: "queued" });
    expect(await pauses()).toEqual([undefined]);
    await end(running);
    expect(await start(row, true)).toMatchObject({ state: "started" });
    expect(await list()).toEqual([]);
  });

  test("a next one nobody starts pauses by itself, and one that started doesn't", async () => {
    const first = await startRun();
    await wait("Second");
    await wait("Third");
    await end(first);
    const second = await start((await next())!);
    // The first check comes while the second runs.
    vi.advanceTimersByTime(2 * 60_000);
    await t.finishInProgressScheduledFunctions();
    expect(await pauses()).toEqual([undefined]);
    if (second.state === "started") await end(second.messageId);
    vi.advanceTimersByTime(2 * 60_000);
    await t.finishInProgressScheduledFunctions();
    expect(await pauses()).toEqual([expect.stringContaining("couldn't be started")]);
  });

  describe("a bot's run", () => {
    const startBot = async () => {
      vi.stubEnv("BOTS_ENABLED", "true");
      const botId = await t.run((ctx) => ctx.db.insert("bots", {
        projectId, ownerId: OWNER, name: "Tidy", instructions: "Tidy up", model: { modelId: "m" }, toolNames: [], skillKeys: [],
        connectionIds: [], creditsPerRun: 5, creditsPerDay: 50, enabled: true, consecutiveFailures: 0, updatedAt: 1,
      }));
      const admit = (dedupeKey: string) => t.mutation(api.botRuns.admitBotRun, { internalKey, botId, ownerId: OWNER, dedupeKey });
      const run = await admit("first");
      if (!run.admitted) throw new Error(run.reason);
      return { runId: run.runId, admit };
    };
    const open = async (runId: Id<"botRuns">) =>
      (await t.mutation(api.botRuns.openRun, { internalKey, runId, runModel }))!.messageId;

    test("lets a message wait, from its admission on, and lives on", async () => {
      const { runId } = await startBot();
      await wait("Second");
      const reply = await open(runId);
      await wait("Third", { steer: true });
      expect(await list()).toMatchObject([{ content: "Second", steer: false }, { content: "Third", steer: false }]);
      expect((await processing()).map(({ _id }) => _id)).toEqual([reply]);
      expect(await t.run((ctx) => ctx.db.get("botRuns", runId))).toMatchObject({ status: "running" });
    });

    test.each<[string, (id: Id<"messages">) => Promise<unknown>]>([
      ["completed", (id) => end(id)],
      ["failed", (id) => end(id, { outcome: "error" })],
      ["reached its limit", (id) => end(id, { stoppedByLimit: true })],
      ["used up its steps", (id) => end(id, { ending: "step_limit" })],
    ])("that %s goes on with what waits, before the next bot", async (_name, finish) => {
      const { runId, admit } = await startBot();
      const reply = await open(runId);
      await wait("Second");
      expect(await finish(reply)).toBe(true);
      expect(await pauses()).toEqual([undefined]);
      expect(await admit("second")).toMatchObject({ admitted: false, reason: "project_busy" });
      expect(await start((await next())!)).toMatchObject({ state: "started" });
    });

    test.each<[string, (runId: Id<"botRuns">) => Promise<unknown>]>([
      ["that is stopped", (runId) => t.mutation(api.botRuns.stopRun, { internalKey, ownerId: OWNER, runId })],
      ["that never got a message", () => t.finishInProgressScheduledFunctions()],
    ])("%s pauses what waits only when nothing starts it", async (_name, finish) => {
      const { runId } = await startBot();
      await wait("Second");
      vi.advanceTimersByTime(6 * 60_000);
      await finish(runId);
      expect(await pauses()).toEqual([undefined]);
      vi.advanceTimersByTime(2 * 60_000);
      await t.finishInProgressScheduledFunctions();
      expect(await pauses()).toEqual([expect.stringContaining("couldn't be started")]);
    });

    test.each(["bot", "import"])("beside an import: what waits starts once, after both are over, the %s first", async (first) => {
      const { runId } = await startBot();
      const reply = await open(runId);
      await t.run((ctx) => ctx.db.patch("projects", projectId, { importStatus: "importing" }));
      await wait("Second");
      const ends = [
        () => end(reply),
        () => t.mutation(api.system.updateImportStatus, { internalKey, projectId, status: "completed" }),
      ];
      if (first === "import") ends.reverse();

      await ends[0]();
      expect(await start((await next())!)).toMatchObject({ state: "queued" });
      // Longer than a start may take: it waits for the other one, so it doesn't pause.
      vi.advanceTimersByTime(2 * 60_000);
      await t.finishInProgressScheduledFunctions();
      expect(await pauses()).toEqual([undefined]);

      await ends[1]();
      const row = (await next())!;
      expect(await start(row)).toMatchObject({ state: "started" });
      expect(await start(row)).toEqual({ state: "gone" });
      expect((await messages()).filter(({ content }) => content === "Second")).toHaveLength(1);
    });
  });

  const pausedAfterStop = async () => {
    const running = await startRun();
    await wait("Second");
    await t.mutation(api.system.updateMessageStatus, { internalKey, messageId: running, status: "cancelled" });
    return running;
  };
});

describe("adding to the run that is going", () => {
  const read = (messageId: Id<"messages">, more: { after?: number; images?: boolean } = {}) =>
    t.mutation(api.messageQueue.readSteers, { internalKey, messageId, images: true, ...more });
  const shown = async () =>
    (await owner().query(api.conversations.getMessages, { conversationId: chatId })).map(({ role, content }) => `${role}: ${content}`);

  test("the run reads each once, and it is in the chat from then on", async () => {
    const running = await startRun();
    await wait("After this");
    await wait("Use blue", { steer: true });
    expect(await list()).toMatchObject([{ content: "Use blue", steer: true }, { content: "After this", steer: false }]);
    const [first] = await read(running);
    expect(first).toMatchObject({ content: "Use blue" });
    expect(await texts()).toEqual(["After this"]);
    expect((await messages()).at(-1)).toMatchObject({ role: "user", content: "Use blue", steeredInto: running });
    // Before its reply, so an app that doesn't know them still has the reply last.
    expect(await shown()).toEqual(["user: First", "user: Use blue", "assistant: "]);

    await wait("And round corners", { steer: true });
    expect((await read(running, { after: first.sentAt })).map(({ content }) => content)).toEqual(["And round corners"]);
    // The answer to that got lost: the run asks again from what it really has.
    expect((await read(running, { after: first.sentAt })).map(({ content }) => content)).toEqual(["And round corners"]);
    expect(await messages()).toHaveLength(4);
  });

  test("a run that ends first leaves them first in line, in their order", async () => {
    const running = await startRun();
    await wait("Other chat", { conversationId: otherChatId });
    await wait("After this");
    await wait("Use blue", { steer: true });
    await wait("And round corners", { steer: true });
    expect(await end(running)).toBe(true);
    expect(await texts()).toEqual(["Use blue", "And round corners", "After this"]);
    expect((await list()).map(({ steer }) => steer)).toEqual([false, false, false]);
    expect(await next()).toMatchObject({ content: "Use blue" });
    // Too late for the ended run, whoever asks.
    expect(await read(running)).toEqual([]);
    expect(await start((await next())!)).toMatchObject({ state: "started" });
  });

  test("Stop holds them like the rest", async () => {
    const running = await startRun();
    await wait("After this");
    await wait("Use blue", { steer: true });
    await t.mutation(api.system.updateMessageStatus, { internalKey, messageId: running, status: "cancelled" });
    expect(await list()).toMatchObject([
      { content: "Use blue", steer: false, paused: expect.any(String) }, { content: "After this", paused: expect.any(String) },
    ]);
  });

  test("with nothing running it is sent, and for a run in another chat it waits", async () => {
    expect(await send("Hi", { steer: true })).toMatchObject({ state: "started" });
    await wait("From the other chat", { conversationId: otherChatId, steer: true });
    expect(await list(otherChatId)).toMatchObject([{ content: "From the other chat", steer: false }]);
  });

  test("a picture the run's model can't read stays for the next run", async () => {
    const image = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      await ctx.db.insert("chatImages", { storageId, projectId, ownerId: OWNER });
      return storageId;
    });
    const running = await startRun();
    await wait("Like this", { steer: true, images: [image] });
    await wait("In blue", { steer: true });
    expect((await read(running, { images: false })).map(({ content }) => content)).toEqual(["In blue"]);
    expect(await texts()).toEqual(["Like this"]);
    expect(await read(running)).toMatchObject([{ content: "In blue" }, { content: "Like this", imageUrls: [expect.any(String)] }]);
  });

  test("can be edited and removed until it is read, and is left out of moves and combining", async () => {
    const running = await startRun();
    const id = await wait("Use blue", { steer: true });
    const gone = await wait("Never mind", { steer: true });
    const after = await wait("After this");
    const last = await wait("Last");
    await owner().mutation(api.messageQueue.update, { id, content: "Use green" });
    await owner().mutation(api.messageQueue.remove, { id: gone });
    await owner().mutation(api.messageQueue.move, { id, direction: "down" });
    await owner().mutation(api.messageQueue.move, { id: after, direction: "up" });
    await owner().mutation(api.messageQueue.move, { id: last, direction: "up" });
    expect(await texts()).toEqual(["Use green", "Last", "After this"]);
    await owner().mutation(api.messageQueue.combine, { conversationId: chatId });
    expect(await texts()).toEqual(["Use green", "Last\n\nAfter this"]);
    expect((await read(running)).map(({ content }) => content)).toEqual(["Use green"]);
    await expect(owner().mutation(api.messageQueue.update, { id, content: "Too late" })).rejects.toThrow("no longer waiting");
  });

  test("only the server reads them", async () => {
    const running = await startRun();
    await expect(t.mutation(api.messageQueue.readSteers, { internalKey: "wrong", messageId: running, images: true })).rejects.toThrow();
  });
});

describe("the list", () => {
  test("moves, edits, removes and combines", async () => {
    await startRun();
    const a = await wait("/seo A", { mode: "plan" });
    await wait("B");
    const c = await wait("C", { model: { modelId: "x" } });
    await owner().mutation(api.messageQueue.move, { id: c, direction: "up" });
    await owner().mutation(api.messageQueue.move, { id: a, direction: "up" });
    expect(await texts()).toEqual(["/seo A", "C", "B"]);
    await owner().mutation(api.messageQueue.move, { id: a, direction: "down" });
    expect(await texts()).toEqual(["C", "/seo A", "B"]);
    await owner().mutation(api.messageQueue.combine, { conversationId: chatId });
    expect(await list()).toMatchObject([{ _id: c, content: "/seo C\n\nA\n\nB" }]);
    expect((await list())[0].mode).toBeUndefined();
    await owner().mutation(api.messageQueue.remove, { id: c });
    expect(await list()).toEqual([]);
    await expect(owner().mutation(api.messageQueue.update, { id: c, content: "Late" })).rejects.toThrow("no longer waiting");
  });

  test("keeps a message's limits on an edit and a combine", async () => {
    await startRun();
    const id = await wait("A".repeat(30_000));
    await wait("B".repeat(30_000));
    const edit = (content: string) => owner().mutation(api.messageQueue.update, { id, content });
    await expect(edit(" ")).rejects.toThrow("Write something");
    await expect(edit("x".repeat(50_001))).rejects.toThrow("50,000");
    await expect(edit(`token ghp_${"a1B2".repeat(9)}`)).rejects.toThrow("Credentials");
    await expect(owner().mutation(api.messageQueue.combine, { conversationId: chatId })).rejects.toThrow("too much");
    expect(await texts()).toEqual(["A".repeat(30_000), "B".repeat(30_000)]);
  });

  test("gives another user nothing", async () => {
    await startRun();
    const id = await wait("Mine");
    const as = stranger();
    await expect(as.query(api.messageQueue.list, { conversationId: chatId })).rejects.toThrow("Unauthorized");
    await expect(as.mutation(api.messageQueue.update, { id, content: "Theirs" })).rejects.toThrow("Unauthorized");
    await expect(as.mutation(api.messageQueue.move, { id, direction: "up" })).rejects.toThrow("Unauthorized");
    await expect(as.mutation(api.messageQueue.remove, { id })).rejects.toThrow("Unauthorized");
    await expect(as.mutation(api.messageQueue.combine, { conversationId: chatId })).rejects.toThrow("Unauthorized");
    await expect(t.query(api.messageQueue.list, { conversationId: chatId })).rejects.toThrow("Unauthorized");
    expect(await t.query(api.messageQueue.projectOf, { internalKey, ownerId: "user_stranger", queuedId: id })).toBeNull();
    expect(await t.query(api.messageQueue.projectOf, { internalKey, ownerId: OWNER, queuedId: "nonsense" })).toBeNull();
    expect(await texts()).toEqual(["Mine"]);
  });

  test.each([
    ["send", () => t.mutation(api.messageQueue.send, { internalKey: "no", ownerId: OWNER, conversationId: chatId, content: "x" })],
    ["next", () => t.query(api.messageQueue.next, { internalKey: "no", projectId })],
    ["pause", () => t.mutation(api.messageQueue.pause, { internalKey: "no", projectId })],
    ["projectOf", () => t.query(api.messageQueue.projectOf, { internalKey: "no", ownerId: OWNER, queuedId: "x" })],
  ])("%s needs the internal key", async (_name, call) => {
    await expect(call()).rejects.toThrow("Invalid internal key");
  });
});

test("goes with its project", async () => {
  await startRun();
  await wait("Second");
  await wait("Other chat", { conversationId: otherChatId });
  while (!(await t.run((ctx) => deleteProjectBatch(ctx, projectId))));
  expect(await t.run((ctx) => ctx.db.query("queuedMessages").collect())).toEqual([]);
});

describe("asking beside the run (ADR 0024)", () => {
  const ask = async (content = "Why?", more: SendArgs = {}) => {
    const sent = await send(content, { aside: true, mode: "plan", ...more });
    if (sent.state !== "started") throw new Error(sent.state);
    return sent.messageId;
  };
  const stop = (messageId: Id<"messages">) =>
    t.mutation(api.system.updateMessageStatus, { internalKey, messageId, status: "cancelled" });
  const running = async () => (await processing()).map(({ _id }) => _id);
  const events = () => t.run((ctx) => ctx.db.query("activationEvents").collect());

  test("starts at once, read-only, and the run and what waits stay as they are", async () => {
    const run = await startRun();
    await wait("After this");
    expect(await send("Why?", { aside: true, runModel: undefined })).toEqual({ state: "idle" });
    // Whatever mode the caller names.
    const answer = await ask("Why?", { mode: "swarm" });
    expect((await messages()).slice(-2)).toMatchObject([
      { role: "user", content: "Why?", aside: true }, { _id: answer, aside: true, mode: "plan", status: "processing" },
    ]);
    expect(await running()).toEqual([run, answer]);
    expect(await texts()).toEqual(["After this"]);
    // Only the run counts as one.
    expect((await events()).filter(({ name }) => name === "run_started")).toHaveLength(1);
    await wait("And this");
    await wait("Use blue", { steer: true });
    expect(await t.run((ctx) => ctx.db.query("queuedMessages").collect())).toMatchObject([{}, {}, { steer: run }]);
  });

  test("one at a time, also when two are sent at once", async () => {
    await startRun();
    const states = (await Promise.all([send("A", { aside: true }), send("B", { aside: true })])).map(({ state }) => state);
    expect(states.sort()).toEqual(["answering", "started"]);
    expect(await processing()).toHaveLength(2);
    expect(await list()).toEqual([]);
  });

  test("without a run it is sent as usual, and for a run in another chat it waits", async () => {
    await ask("Hi");
    expect((await messages()).some(({ aside }) => aside)).toBe(false);
    expect(await send("Other chat", { conversationId: otherChatId, aside: true })).toMatchObject({ state: "queued" });
  });

  test("refuses another user and someone else's picture", async () => {
    await startRun();
    await expect(send("Hi", { aside: true, ownerId: "user_stranger" })).rejects.toThrow("Unauthorized");
    const image = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["x"]));
      await ctx.db.insert("chatImages", { storageId, projectId, ownerId: "user_stranger" });
      return storageId;
    });
    await expect(send("Hi", { aside: true, images: [image] })).rejects.toThrow("Image not found");
    expect(await messages()).toHaveLength(2);
  });

  test("can't start a goal, replace a request or be a waiting message", async () => {
    const run = await startRun();
    const goal = { maxRounds: 3, maxCredits: 5 };
    const replace = { messageId: run, checkpointId: null, lastSeenId: run };
    const waiting = await send("Second");
    if (waiting.state !== "queued") throw new Error(waiting.state);
    const queued = { id: waiting.queuedId, version: 0, asked: true };
    for (const more of [{ goal }, { replace }, { queued }]) {
      await expect(send("Why?", { aside: true, ...more })).rejects.toThrow("beside a run");
    }
    expect(await processing()).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("chatGoals").collect())).toEqual([]);
  });

  test.each([
    ["an answer", (id: Id<"messages">) => end(id)],
    ["a failure", (id: Id<"messages">) => end(id, { outcome: "error" })],
    ["no credits left", (id: Id<"messages">) => end(id, { stoppedByLimit: true, ending: "credits" })],
    ["its step limit", (id: Id<"messages">) => end(id, { ending: "step_limit" })],
    ["a stop", stop],
    ["a stop just after the end", async (id: Id<"messages">) => { await end(id); await stop(id); }],
  ])("its ending by %s leaves a goal alone, in a round and between two", async (_name, finish) => {
    const goals = () => t.run((ctx) => ctx.db.query("chatGoals").collect());
    const sent = await send("Every page has a footer", { goal: { maxRounds: 3, maxCredits: 5 } });
    if (sent.state !== "started") throw new Error(sent.state);
    await finish(await ask());
    expect(await goals()).toMatchObject([{ status: "active", round: 1 }]);

    const answer = await ask();
    await end(sent.messageId, { goalRound: { wroteFiles: true, verified: true, buildFailed: false } });
    await finish(answer);
    expect(await goals()).toMatchObject([{ status: "active", round: 2 }]);
    expect(await t.run((ctx) => ctx.db.query("queuedMessages").collect())).toMatchObject([{ goalId: sent.goalId }]);
    expect(await pauses()).toEqual([undefined]);
  });

  test("can't write a file, while the run can", async () => {
    const run = await startRun();
    const answer = await ask();
    const file = (messageId: Id<"messages">, name: string) =>
      t.mutation(api.system.createFile, { internalKey, projectId, messageId, name, content: "x" });
    await expect(file(answer, "a.ts")).rejects.toThrow("can't change files");
    await file(run, "b.ts");
    expect((await t.run((ctx) => ctx.db.query("files").collect())).map(({ name }) => name)).toEqual(["b.ts"]);
  });

  test.each([
    ["an answer", (id: Id<"messages">) => end(id)],
    ["a failure", (id: Id<"messages">) => end(id, { outcome: "error" })],
    ["going in circles", (id: Id<"messages">) => end(id, { stuck: { reason: "repeated-error" } })],
    ["no credits left", (id: Id<"messages">) => end(id, { stoppedByLimit: true })],
    ["its step limit", (id: Id<"messages">) => end(id, { ending: "step_limit" })],
    ["a stop", stop],
    ["a stop just after the end", async (id: Id<"messages">) => { await end(id); await stop(id); }],
  ])("its ending by %s leaves the run and the queue alone", async (_name, finish) => {
    const run = await startRun();
    await wait("Second");
    const answer = await ask();
    await finish(answer);
    expect(await running()).toEqual([run]);
    expect(await pauses()).toEqual([undefined]);
    // Nor does a repeated step start what waits.
    expect(await end(answer)).toBe(false);
    expect((await events()).filter(({ name }) => name === "run_finished")).toEqual([]);
    expect(await end(run)).toBe(true);
  });

  test("a lost one is closed without pausing the queue", async () => {
    await startRun();
    await wait("Second");
    const answer = await ask();
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
    const [run] = await running();
    await t.mutation(api.system.upsertMessageSteps, {
      internalKey, messageId: run, steps: [{ id: "s", kind: "thinking", text: "On it", status: "running", startedAt: Date.now() }],
    });
    await t.mutation(internal.maintenance.failLostMessageRuns, {});
    expect(await running()).toEqual([run]);
    expect((await messages()).find(({ _id }) => _id === answer)?.status).toBe("completed");
    expect(await pauses()).toEqual([undefined]);
  });

  test("the next message starts when the run ends, although an answer is still open", async () => {
    const run = await startRun();
    await wait("Second");
    const answer = await ask();
    expect(await end(run)).toBe(true);
    const second = await start((await next())!);
    expect(second).toMatchObject({ state: "started" });
    expect(await running()).toContain(answer);
    expect(await processing()).toHaveLength(2);
  });

  test("only the run counts as the project's, and each shows its own steps", async () => {
    const run = await startRun();
    const answer = await ask();
    for (const [messageId, text] of [[run, "Building"], [answer, "Reading"]] as const) {
      await t.mutation(api.system.upsertMessageSteps, {
        internalKey, messageId, steps: [{ id: "s", kind: "thinking", text, status: "running", startedAt: 1 }],
      });
    }
    const active = (messageId?: Id<"messages">) => owner().query(api.conversations.getActiveRun, { projectId, messageId });
    expect(await active()).toMatchObject({ messageId: run, steps: [{ text: "Building" }] });
    expect(await active(answer)).toMatchObject({ messageId: answer, steps: [{ text: "Reading" }] });
    await expect(stranger().query(api.conversations.getActiveRun, { projectId, messageId: answer })).rejects.toThrow("Unauthorized");
    const foreign = await t.run((ctx) => ctx.db.insert("projects", { name: "Theirs", ownerId: "user_stranger", updatedAt: 1 }));
    expect(await stranger().query(api.conversations.getActiveRun, { projectId: foreign, messageId: answer })).toBeNull();

    const archive = () => owner().mutation(api.projects.archive, { id: projectId });
    await expect(archive()).rejects.toThrow("An agent is working");
    await end(run);
    expect(await active()).toBeNull();
    expect(await owner().query(api.conversations.getRunState, { projectId })).toMatchObject({ isRunning: false });
    await archive();
  });

  test("many questions don't hide what was added to the run", async () => {
    const run = await startRun();
    for (let i = 0; i < 6; i++) await end(await ask(`Question ${i}`));
    await wait("Use blue", { steer: true });
    const read = () => t.mutation(api.messageQueue.readSteers, { internalKey, messageId: run, images: true });
    expect(await read()).toMatchObject([{ content: "Use blue" }]);
    expect(await read()).toMatchObject([{ content: "Use blue" }]);
  });

  test("needs credits and is charged like any run", async () => {
    await startRun();
    const answer = await ask();
    const claim = (runId: string) =>
      t.mutation(api.credits.claimExecution, { internalKey, messageId: answer, projectId, conversationId: chatId, runId });
    const left = async (periodUsed: number) => t.run(async (ctx) => {
      const account = await ctx.db.query("creditAccounts").first();
      if (account) await ctx.db.patch("creditAccounts", account._id, { periodUsed });
      else await ctx.db.insert("creditAccounts", { userId: OWNER, plan: "free", ...currentUsage(null, Date.now()), periodUsed });
    });
    await left(1_000_000);
    expect(await claim("r1")).toMatchObject({ allowed: false, reason: expect.stringContaining("credits") });
    await left(0);
    expect(await claim("r1")).toMatchObject({ allowed: true, mode: "plan", limit: expect.any(Number) });
    await t.mutation(api.credits.recordRunUsage, {
      internalKey, messageId: answer, source: "platform", inputTokens: 1000, outputTokens: 100, costUsd: 0.04,
    });
    expect(await t.run((ctx) => ctx.db.query("creditLedger").collect())).toMatchObject([{ userId: OWNER, messageId: answer, credits: 6 }]);
  });
});
