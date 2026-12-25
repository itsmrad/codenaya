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
  return {
    start: (texts: string[], internalKey = "key") => t.mutation(api.proofPoints.start, { internalKey, messageId, texts }),
    points: async () => (await t.run((ctx) => ctx.db.get("messages", messageId)))?.proofPoints,
  };
};

test("puts at most five short points on a running reply, none checked yet", async () => {
  const { start, points } = await seed("processing");
  expect(await start(["x".repeat(300), "b", "c", "d", "e", "f"])).toBe(true);
  const saved = (await points())!;
  expect(saved.map(({ text }) => text)).toEqual(["x".repeat(100), "b", "c", "d", "e"]);
  expect(saved.every(({ status }) => status === "unchecked")).toBe(true);
});

test("leaves a stopped reply as it was", async () => {
  const { start, points } = await seed("cancelled");
  expect(await start(["late"])).toBe(false);
  expect(await points()).toBeUndefined();
});

test("refuses a caller without the internal key", async () => {
  const { start, points } = await seed("processing");
  await expect(start(["mine"], "wrong")).rejects.toThrow();
  expect(await points()).toBeUndefined();
});

test("gives the reply the points as they stand, after a later write too", async () => {
  const t = convexTest(schema, modules);
  const messageId = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "alice", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    return ctx.db.insert("messages", {
      projectId, conversationId, role: "assistant", content: "", status: "processing",
      proofPoints: [{ text: "A", status: "verified" }], proofCheckedAt: 50,
      steps: [{ id: "1", kind: "tool", tool: "checkBuild", status: "done", startedAt: 10 }],
    });
  });
  const standing = () => t.query(api.proofPoints.standing, { internalKey: "key", messageId });
  expect(await standing()).toEqual([{ text: "A", status: "verified" }]);
  await t.run(async (ctx) => {
    const message = (await ctx.db.get("messages", messageId))!;
    await ctx.db.patch("messages", messageId, { steps: [...message.steps!, { id: "2", kind: "tool", tool: "editFile", status: "done", startedAt: 60 }] });
  });
  expect(await standing()).toEqual([{ text: "A", status: "unchecked" }]);
  await expect(t.query(api.proofPoints.standing, { internalKey: "no", messageId })).rejects.toThrow();
});
