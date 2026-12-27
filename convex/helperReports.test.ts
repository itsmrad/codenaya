// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { readRun } from "./messageSteps";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";

const setup = async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", mode: "swarm", status: "processing",
    });
    return { projectId, conversationId, messageId };
  });
  const { projectId, messageId } = ids;
  const create = (tasks: { taskId: string; title: string; role?: "worker" | "sub-orchestrator"; parentTaskId?: string }[]) =>
    t.mutation(api.agentTasks.createTasks, {
      internalKey, projectId, messageId, byok: true,
      tasks: tasks.map((task) => ({
        role: "worker" as const, brief: "Build it", ownedPaths: [`src/${task.taskId}`], modelId: "m", model: "M", ...task,
      })),
    });
  const [pages, nav] = await create([{ taskId: "pages", title: "Pages", role: "sub-orchestrator" }, { taskId: "nav", title: "Navigation" }]);
  return {
    t, ...ids, pages, nav, create,
    finish: (agentTaskId: Id<"agentTasks">, end: { status?: "done" | "error"; summary?: string; error?: string; writtenPaths?: string[]; unfinished?: boolean } = {}) =>
      t.mutation(api.agentTasks.finishTask, { internalKey, agentTaskId, status: "done", ...end }),
    stop: (agentTaskId: Id<"agentTasks">) => t.withIdentity({ subject: ALICE }).mutation(api.agentTasks.stopTask, { agentTaskId }),
    look: () => t.query(api.helperReports.look, { internalKey, messageId, images: false }),
    read: (turn: number) => t.mutation(api.helperReports.read, { internalKey, messageId, turn }),
    items: async () => (await t.run(async (ctx) => (await readRun(ctx, (await ctx.db.get("messages", messageId))!)).steps))?.map(({ text, agentTaskId }) => [text, agentTaskId]) ?? [],
  };
};

beforeEach(() => { vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey); });
afterEach(() => { vi.unstubAllEnvs(); });

test("nobody without the internal key looks or reads", async () => {
  const { t, messageId, nav } = await setup();
  const wrong = { internalKey: "wrong", messageId };
  await expect(t.query(api.helperReports.look, { ...wrong, images: false })).rejects.toThrow();
  await expect(t.mutation(api.helperReports.read, { ...wrong, turn: 1 })).rejects.toThrow();
  await expect(t.mutation(api.agentTasks.confirmStop, { internalKey: "wrong", agentTaskId: nav })).rejects.toThrow();
});

test("each report goes to the first turn that asks, and to that turn again", async () => {
  const { finish, look, read, pages, nav } = await setup();
  expect(await look()).toMatchObject({ ended: false, unread: false, open: [{ agentTaskId: pages, role: "sub-orchestrator" }, { agentTaskId: nav, role: "worker" }] });

  await finish(nav, { summary: "Built the nav.", writtenPaths: ["src/nav/index.tsx"], unfinished: true });
  expect(await look()).toMatchObject({ unread: true, open: [{ agentTaskId: pages }] });
  const first = await read(3);
  expect(first).toEqual({
    reports: [{ taskId: "nav", title: "Navigation", ownedPaths: ["src/nav"], status: "unfinished", summary: "Built the nav.", writtenPaths: ["src/nav/index.tsx"], stoppedWorkers: [], stoppedByAgent: false, unreadNotes: [] }],
    messages: [],
    open: [{ taskId: "pages", title: "Pages", ownedPaths: ["src/pages"] }],
  });
  // Its answer was lost.
  expect(await read(3)).toEqual(first);
  expect((await read(4)).reports).toEqual([]);
  expect(await look()).toMatchObject({ unread: false });

  await finish(pages, { status: "error", error: "It ran out of time." });
  expect(await read(5)).toMatchObject({ reports: [{ taskId: "pages", status: "error", summary: "It ran out of time." }], open: [] });
});

test("a stopped helper is over once its worker has ended, and one that never began at once", async () => {
  const { create, finish, stop, look, read, t, pages, nav } = await setup();
  const [menu] = await create([{ taskId: "pages/menu", title: "Menu page", parentTaskId: "pages" }]);
  await stop(menu);
  await stop(nav);
  expect((await look()).open).toHaveLength(2);
  expect((await read(1)).reports).toEqual([]);

  await finish(nav, { summary: "Unfinished", writtenPaths: ["src/nav/index.tsx"] });
  // A repeated end changes nothing.
  await finish(nav, { writtenPaths: [] });
  await finish(pages, { summary: "Built the others.", writtenPaths: [] });
  expect(await read(2)).toMatchObject({
    reports: [
      { taskId: "pages", status: "done", stoppedWorkers: ["Menu page"] },
      { taskId: "nav", status: "stopped", writtenPaths: ["src/nav/index.tsx"] },
    ],
    open: [],
  });

  const other = await setup();
  await other.stop(other.nav);
  await other.t.mutation(api.agentTasks.confirmStop, { internalKey, agentTaskId: other.nav });
  expect(await other.read(1)).toMatchObject({ reports: [{ taskId: "nav", status: "stopped", writtenPaths: [] }] });
  // It says nothing about a task that nobody stopped.
  await t.mutation(api.agentTasks.confirmStop, { internalKey, agentTaskId: pages });
  await other.t.mutation(api.agentTasks.confirmStop, { internalKey, agentTaskId: other.pages });
  expect((await other.look()).open).toMatchObject([{ agentTaskId: other.pages }]);
});

test("what became of each helper is in the chat once, and not what became of a helper's own workers", async () => {
  const { create, finish, stop, items, pages, nav } = await setup();
  const [menu] = await create([{ taskId: "pages/menu", title: "Menu page", parentTaskId: "pages" }]);
  await finish(menu);
  await finish(nav, { unfinished: true });
  await finish(nav);
  await stop(pages);
  await finish(pages, { summary: "Unfinished", writtenPaths: [] });
  expect(await items()).toEqual([["Navigation stopped before all of it was done", nav], ["Pages stopped", pages]]);
});

test("an ended reply gets no more items, and the look says it ended", async () => {
  const { t, messageId, finish, look, items, nav } = await setup();
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "cancelled" }));
  await finish(nav);
  expect(await items()).toEqual([]);
  expect(await look()).toEqual({ ended: true, unread: false, open: [] });
});

test("the look sees what the user added to the run, until it was read", async () => {
  const { t, conversationId, messageId, look } = await setup();
  const send = (content: string, steer?: true) => t.mutation(api.messageQueue.send, { internalKey, ownerId: ALICE, conversationId, content, ...(steer ? { steer } : {}) });
  expect(await send("After this")).not.toHaveProperty("wakes");
  expect(await look()).toMatchObject({ unread: false });
  expect(await send("Use blue", true)).toMatchObject({ state: "queued", wakes: messageId });
  expect(await look()).toMatchObject({ unread: true });

  const [read] = await t.mutation(api.messageQueue.readSteers, { internalKey, messageId, images: false });
  // Until the run knows it has them, it is still news.
  expect(await look()).toMatchObject({ unread: true });
  expect(await t.query(api.helperReports.look, { internalKey, messageId, images: false, after: read.sentAt })).toMatchObject({ unread: false });
});

test("only a swarm's reply is woken", async () => {
  const { t, conversationId, messageId } = await setup();
  await t.run((ctx) => ctx.db.patch("messages", messageId, { mode: undefined }));
  expect(await t.mutation(api.messageQueue.send, { internalKey, ownerId: ALICE, conversationId, content: "Use blue", steer: true })).not.toHaveProperty("wakes");
});

test("no snapshot is stored for a swarm that no helper works in any more", async () => {
  const { t, messageId, finish, pages, nav } = await setup();
  const store = () => t.mutation(api.agentTasks.setSeedSnapshot, { internalKey, messageId, snapshotId: "snap" });
  await finish(pages);
  await store();
  await finish(nav);
  await expect(store()).rejects.toMatchObject({ data: { code: "CONFLICT" } });
});
