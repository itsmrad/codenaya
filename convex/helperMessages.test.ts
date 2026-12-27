// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { readRun } from "./messageSteps";
import schema from "./schema";
import { MAX_HELPER_MESSAGE_CHARS, MAX_MESSAGES_FROM_HELPER, MAX_MESSAGES_TO_HELPER } from "./swarm";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";

const setup = async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "user_alice", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", mode: "swarm", status: "processing" });
    return { projectId, messageId };
  });
  const { projectId, messageId } = ids;
  const create = (tasks: { taskId: string; title: string; role: "worker" | "sub-orchestrator"; parentTaskId?: string }[]) =>
    t.mutation(api.agentTasks.createTasks, {
      internalKey, projectId, messageId, byok: true,
      tasks: tasks.map((task) => ({ brief: "Build it", ownedPaths: [`src/${task.taskId}`], modelId: "m", model: "M", ...task })),
    });
  const [pages, nav] = await create([{ taskId: "pages", title: "Pages", role: "sub-orchestrator" }, { taskId: "nav", title: "Navigation", role: "worker" }]);
  const [menu] = await create([{ taskId: "pages/menu", title: "Menu page", role: "worker", parentTaskId: "pages" }]);
  return {
    t, ...ids, pages, nav, menu,
    toMain: (agentTaskId: Id<"agentTasks">, text: string, asks = false) => t.mutation(api.helperMessages.toMain, { internalKey, agentTaskId, text, asks }),
    toHelper: (helper: string, text: string) => t.mutation(api.helperMessages.toHelper, { internalKey, messageId, helper, text }),
    stopHelper: (helper: string) => t.mutation(api.helperMessages.stopHelper, { internalKey, messageId, helper }),
    byHelper: (agentTaskId: Id<"agentTasks">, turn: number) => t.mutation(api.helperMessages.readByHelper, { internalKey, agentTaskId, turn }),
    finish: (agentTaskId: Id<"agentTasks">) => t.mutation(api.agentTasks.finishTask, { internalKey, agentTaskId, status: "done", summary: "Built it.", writtenPaths: [] }),
    look: () => t.query(api.helperReports.look, { internalKey, messageId, images: false }),
    read: (turn: number) => t.mutation(api.helperReports.read, { internalKey, messageId, turn }),
    endRun: () => t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" })),
    items: async () => (await t.run(async (ctx) => (await readRun(ctx, (await ctx.db.get("messages", messageId))!)).steps))?.map(({ text, agentTaskId }) => [text, agentTaskId]) ?? [],
  };
};

beforeEach(() => { vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey); });
afterEach(() => { vi.unstubAllEnvs(); });

test("nobody without the internal key writes, reads or stops", async () => {
  const { t, messageId, nav } = await setup();
  const wrong = { internalKey: "wrong" };
  await expect(t.mutation(api.helperMessages.toMain, { ...wrong, agentTaskId: nav, text: "Hi", asks: false })).rejects.toThrow();
  await expect(t.mutation(api.helperMessages.toHelper, { ...wrong, messageId, helper: "nav", text: "Hi" })).rejects.toThrow();
  await expect(t.mutation(api.helperMessages.stopHelper, { ...wrong, messageId, helper: "nav" })).rejects.toThrow();
  await expect(t.mutation(api.helperMessages.readByHelper, { ...wrong, agentTaskId: nav, turn: 0 })).rejects.toThrow();
});

test("a helper's question goes to one turn of the main agent, and into the chat", async () => {
  const { toMain, look, read, items, nav } = await setup();
  expect((await look()).unread).toBe(false);
  expect(await toMain(nav, "Is there a logo?", true)).toBe("sent");
  // The step ran twice.
  expect(await toMain(nav, "Is there a logo?", true)).toBe("sent");
  expect((await look()).unread).toBe(true);

  const first = await read(2);
  expect(first).toMatchObject({ reports: [], messages: [{ taskId: "nav", title: "Navigation", text: "Is there a logo?", asks: true }] });
  expect(await read(2)).toEqual(first);
  expect((await read(3)).messages).toEqual([]);
  expect((await look()).unread).toBe(false);

  await toMain(nav, "The type Dish has no price.");
  expect(await items()).toEqual([["Navigation asks: Is there a logo?", nav], ["Navigation says: The type Dish has no price.", nav]]);
});

test("the main agent's correction goes to one turn of that helper", async () => {
  const { toHelper, byHelper, items, nav, pages } = await setup();
  expect(await toHelper("nav", "Make it blue.")).toBe("sent");
  expect(await byHelper(pages, 0)).toEqual([]);
  expect(await byHelper(nav, 1)).toEqual(["Make it blue."]);
  expect(await byHelper(nav, 1)).toEqual(["Make it blue."]);
  expect(await byHelper(nav, 2)).toEqual([]);
  expect(await items()).toEqual([["To Navigation: Make it blue.", nav]]);
});

test("the same words again are delivered once the first ones were read", async () => {
  const { toMain, toHelper, byHelper, read, items, nav } = await setup();
  await toHelper("nav", "Yes.");
  expect(await byHelper(nav, 1)).toEqual(["Yes."]);
  expect(await toHelper("nav", "Yes.")).toBe("sent");
  // The step ran twice.
  expect(await toHelper("nav", "Yes.")).toBe("sent");
  expect(await byHelper(nav, 2)).toEqual(["Yes."]);
  expect(await byHelper(nav, 3)).toEqual([]);
  expect(await items()).toEqual([["To Navigation: Yes.", nav], ["To Navigation: Yes.", nav]]);

  await toMain(nav, "Done?", true);
  await read(4);
  await toMain(nav, "Done?", true);
  expect((await read(5)).messages).toMatchObject([{ text: "Done?" }]);
});

test("a correction that a helper ended without reading is in its report", async () => {
  const { toHelper, byHelper, finish, read, nav } = await setup();
  await toHelper("nav", "Make it blue.");
  await byHelper(nav, 0);
  await toHelper("nav", "And round.");
  await finish(nav);
  expect((await read(4)).reports).toMatchObject([{ taskId: "nav", unreadNotes: ["And round."] }]);
});

test("messages are few, short, and only between the main agent and its own helpers at work", async () => {
  const { toMain, toHelper, stopHelper, finish, endRun, nav, menu, pages } = await setup();
  for (let i = 0; i < MAX_MESSAGES_FROM_HELPER; i++) expect(await toMain(nav, `Note ${i}`)).toBe("sent");
  expect(await toMain(nav, "One more")).toBe("full");
  // Each side has its own number.
  for (let i = 0; i < MAX_MESSAGES_TO_HELPER; i++) expect(await toHelper("nav", `Note ${i}`)).toBe("sent");
  expect(await toHelper("nav", "One more")).toBe("full");
  await expect(toMain(pages, "x".repeat(MAX_HELPER_MESSAGE_CHARS + 1))).rejects.toThrow();
  await expect(toMain(pages, " ")).rejects.toThrow();

  // A lead's worker is not the main agent's.
  expect(await toMain(menu, "Hi")).toBe("ended");
  expect(await toHelper("pages/menu", "Hi")).toBe("unknown");
  expect(await stopHelper("pages/menu")).toBe("unknown");
  expect(await toHelper("nobody", "Hi")).toBe("unknown");

  await finish(nav);
  expect([await toMain(nav, "Late"), await toHelper("nav", "Late"), await stopHelper("nav")]).toEqual(["ended", "ended", "ended"]);
  await endRun();
  expect([await toMain(pages, "Late"), await toHelper("pages", "Late"), await stopHelper("pages")]).toEqual(["ended", "ended", "ended"]);
});

test("a helper of another run is unknown", async () => {
  const { t, projectId, nav } = await setup();
  const other = await t.run(async (ctx) => {
    const { conversationId } = (await ctx.db.query("messages").first())!;
    return await ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", mode: "swarm", status: "processing" });
  });
  expect(await t.mutation(api.helperMessages.toHelper, { internalKey, messageId: other, helper: "nav", text: "Hi" })).toBe("unknown");
  expect(await t.mutation(api.helperMessages.stopHelper, { internalKey, messageId: other, helper: "nav" })).toBe("unknown");
  expect(await t.run((ctx) => ctx.db.get("agentTasks", nav))).toMatchObject({ status: "queued" });
});

test("a helper that the main agent stops takes its workers along, and reports once it has ended", async () => {
  const { t, stopHelper, finish, look, read, items, pages, menu } = await setup();
  expect(await stopHelper("pages")).toBe("stopped");
  expect(await stopHelper("pages")).toBe("stopped");
  for (const id of [pages, menu]) expect(await t.run((ctx) => ctx.db.get("agentTasks", id))).toMatchObject({ status: "error", stoppedByUser: true, stoppedByAgent: true });
  expect((await look()).open).toHaveLength(2);
  await finish(pages);
  expect((await read(1)).reports).toMatchObject([{ taskId: "pages", status: "stopped", stoppedByAgent: true }]);
  expect(await items()).toEqual([["Pages stopped", pages]]);
});
