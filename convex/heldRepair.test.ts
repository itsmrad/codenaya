// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey));
afterEach(() => vi.unstubAllEnvs());

/** src/ > app.ts ("one") and old.ts ("old"). */
const setup = async () => {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: ALICE });
  const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 0 }));
  const srcId = await t.mutation(api.system.createFolder, { internalKey, projectId, name: "src" });
  await t.mutation(api.system.createFiles, {
    internalKey, projectId, parentId: srcId, files: [{ name: "app.ts", content: "one" }, { name: "old.ts", content: "old" }],
  });
  const apply = (changes: Array<{ path: string; base: string | null; content: string | null }>, key = internalKey) =>
    t.mutation(api.system.applyHeldRepair, { internalKey: key, projectId, changes });
  const files = async () => {
    const rows = await t.run((ctx) => ctx.db.query("files").collect());
    const texts = new Map((await t.run((ctx) => ctx.db.query("fileContents").collect())).map(({ fileId, content }) => [fileId, content]));
    return Object.fromEntries(rows.filter(({ type }) => type === "file").map(({ _id, name }) => [name, texts.get(_id)]).sort());
  };
  return { t, alice, projectId, srcId, apply, files };
};

const FIX = [
  { path: "src/app.ts", base: "one", content: "two" },
  { path: "src/old.ts", base: "old", content: null },
  { path: "src/lib/deep/new.ts", base: null, content: "new" },
];

test("adds the whole repair, and a retried step finds it there", async () => {
  const { t, apply, files } = await setup();
  expect(await apply(FIX)).toBeNull();
  const after = { "app.ts": "two", "new.ts": "new" };
  expect(await files()).toEqual(after);
  expect(await apply(FIX)).toBeNull();
  expect(await files()).toEqual(after);
  expect((await t.run((ctx) => ctx.db.query("files").collect())).filter(({ type }) => type === "folder").map(({ name }) => name)).toEqual(["src", "lib", "deep"]);
});

test("writes nothing when one of its files was changed, made, deleted or locked meanwhile", async () => {
  const { t, alice, apply, files, projectId, srcId } = await setup();
  const before = await files();
  const [app] = await t.run((ctx) => ctx.db.query("files").withIndex("by_project_and_parent_and_name", (q) => q.eq("projectId", projectId).eq("parentId", srcId).eq("name", "app.ts")).collect());
  expect(await apply([FIX[1], { ...FIX[0], base: "zero" }])).toBe("src/app.ts");
  expect(await apply([FIX[1], { ...FIX[0], base: null }])).toBe("src/app.ts");
  expect(await apply([FIX[1], { path: "src/gone.ts", base: "x", content: "y" }])).toBe("src/gone.ts");
  // A file where it needs a folder, and a folder where it needs a file.
  expect(await apply([FIX[1], { path: "src/app.ts/in.ts", base: null, content: "x" }])).toBe("src/app.ts/in.ts");
  expect(await apply([FIX[1], { path: "src", base: null, content: "x" }])).toBe("src");
  await alice.mutation(api.files.setLocked, { id: app._id, locked: true });
  expect(await apply([FIX[1], FIX[0]])).toBe("src/app.ts");
  expect(await files()).toEqual(before);
});

test("refuses a wrong key, a secret file, a path outside and a run that ended", async () => {
  const { t, apply, files, projectId } = await setup();
  const before = await files();
  await expect(apply(FIX, "wrong")).rejects.toThrow();
  await expect(apply([{ path: "src/.env", base: null, content: "KEY=1" }])).rejects.toThrow(/Invalid file path/);
  await expect(apply([{ path: "../x.ts", base: null, content: "x" }])).rejects.toThrow(/Invalid file path/);
  const messageId = await t.run(async (ctx) => {
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 0 });
    return ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", status: "cancelled" });
  });
  await expect(t.mutation(api.system.applyHeldRepair, { internalKey, projectId, messageId, changes: FIX })).rejects.toThrow(/stopped writing/);
  expect(await files()).toEqual(before);
});
