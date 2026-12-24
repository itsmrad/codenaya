// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

beforeEach(() => void vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key"));
afterEach(() => void vi.unstubAllEnvs());

const seed = async (status: "processing" | "cancelled") => {
  const t = convexTest(schema, modules);
  const messageId = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "alice", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    return ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "", status });
  });
  const save = (titles: string[]) =>
    t.mutation(api.system.setRunTodos, {
      internalKey: "key",
      messageId,
      todos: titles.map((title) => ({ title, status: "in_progress" as const })),
    });
  return { save, todos: async () => (await t.run((ctx) => ctx.db.get("messages", messageId)))?.todos };
};

test("cuts a running reply's checklist to its limits", async () => {
  const { save, todos } = await seed("processing");
  expect(await save(["x".repeat(100), ...Array.from({ length: 11 }, (_, i) => `task ${i}`)])).toBe(true);
  const saved = (await todos())!;
  expect(saved).toHaveLength(10);
  expect(saved[0]).toEqual({ title: "x".repeat(80), status: "in_progress" });
  expect(saved.slice(1).every((todo) => todo.status === "pending")).toBe(true);
});

test("leaves a stopped reply as it was", async () => {
  const { save, todos } = await seed("cancelled");
  expect(await save(["late"])).toBe(false);
  expect(await todos()).toBeUndefined();
});
