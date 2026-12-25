// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const style = (kit: string) => ({ world: `${kit} world`, kit, fonts: "pair" });

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey));
afterEach(() => vi.unstubAllEnvs());

test("a new project sees the styles of the owner's last five others, and nobody else's", async () => {
  const t = convexTest(schema, modules);
  const add = (ownerId: string, updatedAt: number, kit?: string) => t.run((ctx) =>
    ctx.db.insert("projects", { name: "App", ownerId, updatedAt, ...(kit ? { styleUsed: style(kit) } : {}) }));
  for (let at = 1; at <= 6; at++) await add("alice", at, `kit-${at}`);
  await add("alice", 7);
  await add("bob", 9, "bobs");
  const projectId = await add("alice", 8);
  const recent = () => t.query(api.system.getRecentStyles, { internalKey, projectId });

  expect((await recent()).map(({ kit }) => kit)).toEqual(["kit-6", "kit-5", "kit-4", "kit-3"]);
  await t.mutation(api.system.saveStyleUsed, { internalKey, projectId, style: { kit: "arcade", fonts: "pair" } });
  expect(await t.run((ctx) => ctx.db.get("projects", projectId))).toMatchObject({ updatedAt: 8, styleUsed: { kit: "arcade", fonts: "pair" } });
  // Its own is no reason to look different.
  expect((await recent()).map(({ kit }) => kit)).not.toContain("arcade");
  await expect(t.query(api.system.getRecentStyles, { internalKey: "wrong", projectId })).rejects.toThrow();
});
