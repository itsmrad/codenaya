// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";

type T = ReturnType<typeof convexTest>;

/** Two projects: A (the run's own) and B, each with a folder and a file. */
async function seedProjects(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const project = async (name: string) => {
      const projectId = await ctx.db.insert("projects", { name, ownerId: "user_alice", updatedAt: now });
      const folderId = await ctx.db.insert("files", { projectId, name: "src", type: "folder", updatedAt: now });
      const fileId = await ctx.db.insert("files", {
        projectId,
        parentId: folderId,
        name: "main.ts",
        type: "file",
        content: `// ${name}`,
        updatedAt: now,
      });
      return { projectId, folderId, fileId };
    };
    return { a: await project("A"), b: await project("B") };
  });
}

// Agent file tools must stay inside the run's project (#209).
describe("system file functions are scoped to the run's project", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("getFileById returns the file only for its own project", async () => {
    const t = convexTest(schema, modules);
    const { a, b } = await seedProjects(t);
    const read = (fileId: typeof a.fileId) =>
      t.query(api.system.getFileById, { internalKey: INTERNAL_KEY, projectId: a.projectId, fileId });

    expect(await read(a.fileId)).toMatchObject({ name: "main.ts", content: "// A" });
    expect(await read(b.fileId)).toBeNull();
  });

  test("getFileById resolves a malformed or wrong-table id to null", async () => {
    const t = convexTest(schema, modules);
    const { a } = await seedProjects(t);
    const read = (fileId: string) =>
      t.query(api.system.getFileById, { internalKey: INTERNAL_KEY, projectId: a.projectId, fileId });

    expect(await read("src/App.tsx")).toBeNull();
    expect(await read(a.projectId)).toBeNull();
  });

  test("a foreign file cannot be updated, renamed or deleted", async () => {
    const t = convexTest(schema, modules);
    const { a, b } = await seedProjects(t);
    const scope = { internalKey: INTERNAL_KEY, projectId: a.projectId };
    const before = await t.run((ctx) => ctx.db.get("files", b.fileId));

    await expect(
      t.mutation(api.system.updateFile, { ...scope, fileId: b.fileId, content: "pwned" })
    ).rejects.toThrow("File not found");
    await expect(
      t.mutation(api.system.renameFile, { ...scope, fileId: b.fileId, newName: "pwned.ts" })
    ).rejects.toThrow("File not found");
    await expect(t.mutation(api.system.deleteFile, { ...scope, fileId: b.folderId })).rejects.toThrow(
      "File not found"
    );

    expect(await t.run((ctx) => ctx.db.get("files", b.fileId))).toEqual(before);
    expect(await t.run((ctx) => ctx.db.get("files", b.folderId))).not.toBeNull();
  });

  test("own files can still be updated, renamed and deleted", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const { a } = await seedProjects(t);
    const scope = { internalKey: INTERNAL_KEY, projectId: a.projectId };

    await t.mutation(api.system.updateFile, { ...scope, fileId: a.fileId, content: "// v2" });
    await t.mutation(api.system.renameFile, { ...scope, fileId: a.fileId, newName: "app.ts" });
    expect(await t.query(api.system.getFileById, { ...scope, fileId: a.fileId })).toMatchObject({
      name: "app.ts",
      content: "// v2",
    });

    await t.mutation(api.system.deleteFile, { ...scope, fileId: a.folderId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.get("files", a.fileId))).toBeNull();
  });

  test("create functions reject a parent folder from another project", async () => {
    const t = convexTest(schema, modules);
    const { a, b } = await seedProjects(t);
    const scope = { internalKey: INTERNAL_KEY, projectId: a.projectId, parentId: b.folderId };
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["png"])));

    await expect(t.mutation(api.system.createFile, { ...scope, name: "x.ts", content: "" })).rejects.toThrow(
      "Parent folder not found"
    );
    await expect(
      t.mutation(api.system.createFiles, { ...scope, files: [{ name: "x.ts", content: "" }] })
    ).rejects.toThrow("Parent folder not found");
    await expect(t.mutation(api.system.createFolder, { ...scope, name: "lib" })).rejects.toThrow(
      "Parent folder not found"
    );
    await expect(
      t.mutation(api.system.createBinaryFile, { ...scope, name: "x.png", storageId })
    ).rejects.toThrow("Parent folder not found");

    const files = await t.run((ctx) => ctx.db.query("files").collect());
    expect(files).toHaveLength(4);
  });

  test("create functions refuse a missing or deleting project", async () => {
    const t = convexTest(schema, modules);
    const { a } = await seedProjects(t);
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["png"])));
    await t.run((ctx) => ctx.db.patch("projects", a.projectId, { deletingAt: 1 }));
    const scope = { internalKey: INTERNAL_KEY, projectId: a.projectId };

    await expect(t.mutation(api.system.createFolder, { ...scope, name: "lib" })).rejects.toThrow("Project not found");
    await expect(
      t.mutation(api.system.createFiles, { ...scope, files: [{ name: "x.ts", content: "" }] })
    ).rejects.toThrow("Project not found");
    await expect(
      t.mutation(api.system.createBinaryFile, { ...scope, name: "x.png", storageId })
    ).rejects.toThrow("Project not found");
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull();
  });

  test("releaseUpload deletes an unclaimed blob and leaves a claimed one", async () => {
    const t = convexTest(schema, modules);
    const { a } = await seedProjects(t);
    const claimed = await t.run((ctx) => ctx.storage.store(new Blob(["kept"])));
    await t.mutation(api.system.createBinaryFile, {
      internalKey: INTERNAL_KEY,
      projectId: a.projectId,
      name: "kept.png",
      storageId: claimed,
    });
    const loose = await t.run((ctx) => ctx.storage.store(new Blob(["gone"])));

    await t.mutation(api.system.releaseUpload, { internalKey: INTERNAL_KEY, storageId: loose });
    await t.mutation(api.system.releaseUpload, { internalKey: INTERNAL_KEY, storageId: claimed });

    expect(await t.run((ctx) => ctx.db.system.get(loose))).toBeNull();
    expect(await t.run((ctx) => ctx.db.system.get(claimed))).not.toBeNull();
  });

  test("createBinaryFile refuses a run that was stopped", async () => {
    const t = convexTest(schema, modules);
    const { a } = await seedProjects(t);
    const { messageId, storageId } = await t.run(async (ctx) => {
      const conversationId = await ctx.db.insert("conversations", { projectId: a.projectId, title: "Chat", updatedAt: 0 });
      const messageId = await ctx.db.insert("messages", {
        projectId: a.projectId, conversationId, role: "assistant", content: "", status: "cancelled",
      });
      return { messageId, storageId: await ctx.storage.store(new Blob(["png"])) };
    });

    await expect(
      t.mutation(api.system.createBinaryFile, {
        internalKey: INTERNAL_KEY, projectId: a.projectId, messageId, name: "hero.png", storageId,
      })
    ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });

  test("createBinaryFile refuses an unknown blob or one another project holds (#211)", async () => {
    const t = convexTest(schema, modules);
    const { a, b } = await seedProjects(t);
    const scope = { internalKey: INTERNAL_KEY, projectId: a.projectId, name: "logo.png" };
    const { foreign, missing } = await t.run(async (ctx) => {
      const foreign = await ctx.storage.store(new Blob(["png"]));
      await ctx.db.insert("files", {
        projectId: b.projectId,
        name: "logo.png",
        type: "file",
        storageId: foreign,
        updatedAt: 0,
      });
      const missing = await ctx.storage.store(new Blob(["png"]));
      await ctx.storage.delete(missing);
      return { foreign, missing };
    });

    for (const storageId of [foreign, missing]) {
      await expect(t.mutation(api.system.createBinaryFile, { ...scope, storageId })).rejects.toThrow(
        "Upload not found"
      );
    }

    const fresh = await t.run((ctx) => ctx.storage.store(new Blob(["png"])));
    const id = await t.mutation(api.system.createBinaryFile, { ...scope, storageId: fresh });
    expect(await t.run((ctx) => ctx.db.get("files", id))).toMatchObject({ storageId: fresh });
  });

  test("create functions reject a file as the parent and accept an own folder", async () => {
    const t = convexTest(schema, modules);
    const { a } = await seedProjects(t);
    const scope = { internalKey: INTERNAL_KEY, projectId: a.projectId };

    await expect(
      t.mutation(api.system.createFolder, { ...scope, parentId: a.fileId, name: "lib" })
    ).rejects.toThrow("Parent folder not found");

    const id = await t.mutation(api.system.createFile, {
      ...scope,
      parentId: a.folderId,
      name: "util.ts",
      content: "",
    });
    expect(await t.run((ctx) => ctx.db.get("files", id))).toMatchObject({
      projectId: a.projectId,
      parentId: a.folderId,
    });
  });
});

describe("system bounded reads and deletes", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Reads only the newest `limit` messages, capped at 50 (#53).
  test("getRecentMessages returns the newest messages, oldest first", async () => {
    const t = convexTest(schema, modules);
    const conversationId = await t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "A", ownerId: "user_alice", updatedAt: 0 });
      const conversationId = await ctx.db.insert("conversations", { projectId, title: "c", updatedAt: 0 });
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("messages", { conversationId, projectId, role: "user", content: `m${i}` });
      }
      return conversationId;
    });
    const recent = (limit: number) =>
      t.query(api.system.getRecentMessages, { internalKey: INTERNAL_KEY, conversationId, limit });

    expect((await recent(3)).map((m) => m.content)).toEqual(["m57", "m58", "m59"]);
    const capped = await recent(1000);
    expect(capped).toHaveLength(50);
    expect(capped.at(-1)!.content).toBe("m59");

    // A replaced message makes room for an older one.
    await t.run((ctx) => ctx.db.patch("messages", capped.at(-2)!._id, { replacedAt: 1 }));
    expect((await recent(3)).map((m) => m.content)).toEqual(["m56", "m57", "m59"]);
  });

  // One bounded batch per call; the caller repeats until done (#212).
  test("cleanup deletes the project's files in batches", async () => {
    const t = convexTest(schema, modules);
    const projectId = await t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "A", ownerId: "user_alice", updatedAt: 0 });
      for (let i = 0; i < 150; i++) {
        await ctx.db.insert("files", { projectId, name: `f${i}`, type: "file", content: "", updatedAt: 0 });
      }
      return projectId;
    });
    const cleanup = () => t.mutation(api.system.cleanup, { internalKey: INTERNAL_KEY, projectId });

    expect(await cleanup()).toEqual({ deleted: 100, done: false });
    expect(await cleanup()).toEqual({ deleted: 50, done: true });
    expect(await t.run((ctx) => ctx.db.query("files").collect())).toEqual([]);
  });
});

// #288: a prompt-created project takes its first conversation title as its name.
describe("updateConversationTitle names a generated project", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const create = (t: T, generated: boolean) =>
    t.mutation(api.system.createProjectWithConversation, {
      internalKey: INTERNAL_KEY,
      projectName: "democratic-mule-coral",
      conversationTitle: "New conversation",
      source: "dashboard",
      ownerId: "user_alice",
      ...(generated ? { nameSource: "generated" as const } : {}),
    });
  const title = (t: T, conversationId: Awaited<ReturnType<typeof create>>["conversationId"], text: string) =>
    t.mutation(api.system.updateConversationTitle, { internalKey: INTERNAL_KEY, conversationId, title: text });
  const project = (t: T, projectId: Awaited<ReturnType<typeof create>>["projectId"]) =>
    t.run((ctx) => ctx.db.get("projects", projectId));

  test("never replaces a title the chat already has", async () => {
    const t = convexTest(schema, modules);
    const { projectId, conversationId } = await create(t, true);
    await t.run((ctx) => ctx.db.patch("conversations", conversationId, { title: "Mine" }));
    await title(t, conversationId, "Generated");
    expect((await t.run((ctx) => ctx.db.get("conversations", conversationId)))?.title).toBe("Mine");
    expect(await project(t, projectId)).toMatchObject({ name: "democratic-mule-coral" });
  });

  test("renames a generated name to the title, once", async () => {
    const t = convexTest(schema, modules);
    const { projectId, conversationId } = await create(t, true);

    await title(t, conversationId, '"Tip Calculator UI Design."');
    expect(await project(t, projectId)).toMatchObject({ name: "Tip Calculator UI Design" });
    expect((await project(t, projectId))?.nameSource).toBeUndefined();

    // A later conversation in the same project never renames it again.
    const second = await t.run((ctx) =>
      ctx.db.insert("conversations", { projectId, title: "New conversation", updatedAt: Date.now() }),
    );
    await title(t, second, "Something Else");
    expect(await project(t, projectId)).toMatchObject({ name: "Tip Calculator UI Design" });
  });

  test("keeps a name the user chose before the title arrived", async () => {
    const t = convexTest(schema, modules);
    const { projectId, conversationId } = await create(t, true);
    await t.withIdentity({ subject: "user_alice" }).mutation(api.projects.rename, { id: projectId, name: "My Tips" });

    await title(t, conversationId, "Tip Calculator UI Design");
    expect(await project(t, projectId)).toMatchObject({ name: "My Tips" });
  });

  test("never renames a project without a generated name", async () => {
    const t = convexTest(schema, modules);
    const { projectId, conversationId } = await create(t, false);

    await title(t, conversationId, "Tip Calculator UI Design");
    expect(await project(t, projectId)).toMatchObject({ name: "democratic-mule-coral" });
  });

  test("clamps an over-long title, and keeps the name when nothing valid is left", async () => {
    const t = convexTest(schema, modules);
    const long = await create(t, true);
    await title(t, long.conversationId, `${"word ".repeat(30)}end`);
    const renamed = await project(t, long.projectId);
    expect(renamed!.name.length).toBeLessThanOrEqual(100);
    expect(renamed!.name.startsWith("word word")).toBe(true);

    const empty = await create(t, true);
    await title(t, empty.conversationId, '""');
    expect(await project(t, empty.projectId)).toMatchObject({ name: "democratic-mule-coral" });
  });
});

describe("updateMessageContent stores follow-up suggestions (#256)", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("keeps at most 3, of at most 100 characters, and none when there are none", async () => {
    const t = convexTest(schema, modules);
    const { a } = await seedProjects(t);
    const [withChips, without] = await t.run(async (ctx) => {
      const conversationId = await ctx.db.insert("conversations", {
        projectId: a.projectId,
        title: "c",
        updatedAt: 0,
      });
      const message = () =>
        ctx.db.insert("messages", {
          conversationId,
          projectId: a.projectId,
          role: "assistant",
          content: "",
          status: "processing",
        });
      return [await message(), await message()];
    });

    await t.mutation(api.system.updateMessageContent, {
      internalKey: INTERNAL_KEY,
      messageId: withChips,
      content: "- Built it.",
      suggestions: ["One", "Two", "x".repeat(150), "Four"],
    });
    await t.mutation(api.system.updateMessageContent, {
      internalKey: INTERNAL_KEY,
      messageId: without,
      content: "- Built it.",
      suggestions: [],
    });

    const [chips, none] = await t.run(async (ctx) =>
      Promise.all([ctx.db.get("messages", withChips), ctx.db.get("messages", without)]),
    );
    expect(chips?.suggestions).toEqual(["One", "Two", "x".repeat(100)]);
    expect(none).not.toHaveProperty("suggestions");
  });
});
