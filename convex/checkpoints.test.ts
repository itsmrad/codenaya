// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { MAX_BOT_CHECKPOINTS_PER_PROJECT, MAX_CHECKPOINT_FILES, MAX_CHECKPOINTS_PER_PROJECT, MAX_DIFF_CHARS, MAX_DIFF_FILES, lineDelta } from "./checkpoints";
import { contextText, documentContext } from "../src/features/conversations/attached-documents";
import { withContents } from "./fileContents";
import { CASCADE_BATCH_SIZE, deleteProjectBatch } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";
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

type T = ReturnType<typeof setup>["t"];

/** A project with `index.html`, `src/main.ts` and `src/app.ts`. */
async function seedProject(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const projectId = await ctx.db.insert("projects", {
      name: "App",
      ownerId: ALICE,
      updatedAt: now,
    });
    const conversationId = await ctx.db.insert("conversations", {
      projectId,
      title: "Chat",
      updatedAt: now,
    });
    const file = (name: string, content: string, parentId?: Id<"files">) =>
      ctx.db.insert("files", { projectId, parentId, name, type: "file", content, updatedAt: now });
    const index = await file("index.html", "<h1>v1</h1>");
    const src = await ctx.db.insert("files", { projectId, name: "src", type: "folder", updatedAt: now });
    const main = await file("main.ts", "console.log(1);", src);
    await file("app.ts", "export {};", src);
    return { projectId, conversationId, index, src, main };
  });
}

const addRun = (t: T, projectId: Id<"projects">, conversationId: Id<"conversations">) =>
  t.run((ctx) =>
    ctx.db.insert("messages", {
      projectId,
      conversationId,
      role: "assistant",
      content: "",
      status: "completed",
    }),
  );

const snapshot = (t: T, projectId: Id<"projects">, messageId: Id<"messages">, label = "Make it blue") =>
  t.mutation(api.system.createProjectCheckpoint, {
    internalKey: INTERNAL_KEY,
    projectId,
    messageId,
    label,
  });

/** The project's files as `path → content`, folders as `path/`. */
const tree = (t: T, projectId: Id<"projects">) =>
  t.run(async (ctx) => {
    const files = await withContents(
      ctx,
      projectId,
      await ctx.db
        .query("files")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .collect(),
    );
    const byId = new Map(files.map((file) => [file._id, file]));
    const pathOf = (id: Id<"files">): string => {
      const file = byId.get(id)!;
      return file.parentId ? `${pathOf(file.parentId)}/${file.name}` : file.name;
    };
    return Object.fromEntries(
      files.map((file) =>
        file.type === "folder"
          ? [`${pathOf(file._id)}/`, null]
          : [pathOf(file._id), file.content ?? file.storageId ?? null],
      ),
    );
  });

describe("checkpoints", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("a run is named after the user's words, not the file attached before them", async () => {
    const { t } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    await snapshot(t, projectId, messageId, `${contextText(documentContext("spec.md", "# Spec"))}\n\nAdd a price list`);
    expect(await t.run((ctx) => ctx.db.query("checkpoints").first())).toMatchObject({ label: "Add a price list" });
  });

  test("a 6 MiB project can be restored, and the restore undone, within a transaction's limits", async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const alice = t.withIdentity({ subject: ALICE });
    const { projectId, conversationId } = await seedProject(t);
    const big = "x".repeat(900 * 1024);
    const fileIds: Id<"files">[] = [];
    for (let i = 0; i < 7; i++) {
      fileIds.push(await t.run(async (ctx) => {
        const fileId = await ctx.db.insert("files", { projectId, name: `big${i}.json`, type: "file", updatedAt: 0 });
        await ctx.db.insert("fileContents", { fileId, projectId, content: big });
        return fileId;
      }));
    }
    const checkpointId = await snapshot(t, projectId, await addRun(t, projectId, conversationId));
    await alice.mutation(api.files.updateFile, { id: fileIds[0]!, content: "changed by the run" });
    const text = () => t.run(async (ctx) =>
      (await ctx.db.query("fileContents").withIndex("by_file", (q) => q.eq("fileId", fileIds[0]!)).unique())!.content);

    const undoId = await alice.mutation(api.checkpoints.restore, { checkpointId });
    expect(await text()).toBe(big);

    await alice.mutation(api.checkpoints.restore, { checkpointId: undoId });
    expect(await text()).toBe("changed by the run");
  });

  test("stop during a multi-batch folder delete, restore, then Undo keeps the logical pre-stop tree", async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, conversationId, src } = await seedProject(t);
    await t.run(async (ctx) => {
      const nested = await ctx.db.insert("files", {
        projectId, parentId: src, name: "000-nested", type: "folder", updatedAt: Date.now(),
      });
      await ctx.db.insert("files", {
        projectId, parentId: nested, name: "deep.ts", type: "file", content: "deep", updatedAt: Date.now(),
      });
      for (let i = 0; i < CASCADE_BATCH_SIZE + 5; i++) {
        await ctx.db.insert("files", {
          projectId, parentId: src, name: `extra-${i}.ts`, type: "file", content: `${i}`, updatedAt: Date.now(),
        });
      }
      const keep = await ctx.db.insert("files", {
        projectId, name: "keep", type: "folder", updatedAt: Date.now(),
      });
      await ctx.db.insert("files", {
        projectId, parentId: keep, name: "app.ts", type: "file", content: "kept at its path", updatedAt: Date.now(),
      });
    });
    const beforeDelete = await tree(t, projectId);
    // Root deletion commits the entire subtree's logical removal. Physical cleanup is still pending.
    const beforeStop = Object.fromEntries(Object.entries(beforeDelete).filter(([path]) => !path.startsWith("src/")));
    const messageId = await addRun(t, projectId, conversationId);
    await snapshot(t, projectId, messageId);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "processing" }));
    await t.mutation(api.system.deleteFile, { internalKey: INTERNAL_KEY, projectId, messageId, fileId: src });
    await t.mutation(internal.files.deleteFolderContents, { projectId, parentId: src });
    expect(await t.run((ctx) => ctx.db.query("files")
      .withIndex("by_project_and_parent_and_name", (q) => q.eq("projectId", projectId).eq("parentId", src))
      .first())).not.toBeNull();
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" });
    const undoCheckpointId = await t.mutation(api.checkpoints.restoreStoppedRun, {
      internalKey: INTERNAL_KEY, ownerId: ALICE, messageId,
    });
    expect(await tree(t, projectId)).toEqual(beforeDelete);
    // Old jobs must not delete the recreated subtree (including nested descendants).
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await tree(t, projectId)).toEqual(beforeDelete);
    expect(undoCheckpointId).not.toBeNull();
    await alice.mutation(api.checkpoints.restore, { checkpointId: undoCheckpointId! });
    expect(await tree(t, projectId)).toEqual(beforeStop);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await tree(t, projectId)).toEqual(beforeStop);
    expect((await tree(t, projectId))["keep/app.ts"]).toBe("kept at its path");
    expect((await tree(t, projectId))["app.ts"]).toBeUndefined();
    expect((await tree(t, projectId))["deep.ts"]).toBeUndefined();
  });

  test("stop and undo restores only after cancellation, fences late writes, and supports Undo", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    await snapshot(t, projectId, messageId);
    const before = await tree(t, projectId);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "processing" }));
    const args = { internalKey: INTERNAL_KEY, ownerId: ALICE, messageId };
    const write = { internalKey: INTERNAL_KEY, projectId, messageId, fileId: index, content: "changed" };
    await t.mutation(api.system.updateFile, write);
    await expect(t.mutation(api.checkpoints.restoreStoppedRun, args)).rejects.toThrow(/Stop/);
    expect(await tree(t, projectId)).not.toEqual(before);
    await t.mutation(api.system.updateMessageStatus, {
      internalKey: INTERNAL_KEY, messageId, status: "cancelled",
    });
    const otherRun = await addRun(t, projectId, conversationId);
    await t.run((ctx) => ctx.db.patch("messages", otherRun, { status: "processing" }));
    await expect(t.mutation(api.checkpoints.restoreStoppedRun, args)).rejects.toThrow(/Stop/);
    await t.run((ctx) => ctx.db.patch("messages", otherRun, { status: "cancelled" }));
    const stopped = await tree(t, projectId);
    const undoCheckpointId = await t.mutation(api.checkpoints.restoreStoppedRun, args);
    expect(await tree(t, projectId)).toEqual(before);
    await expect(t.mutation(api.system.updateFile, write)).rejects.toThrow(/stopped writing/);
    await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "late" });
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "processing" });
    expect((await t.run((ctx) => ctx.db.get("messages", messageId)))?.status).toBe("cancelled");
    expect(await tree(t, projectId)).toEqual(before);
    expect(undoCheckpointId).not.toBeNull();
    await alice.mutation(api.checkpoints.restore, { checkpointId: undoCheckpointId! });
    expect(await tree(t, projectId)).toEqual(stopped);
  });

  test("stop and undo restores a run that finished just before the Stop", async () => {
    const { t } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    await snapshot(t, projectId, messageId);
    const before = await tree(t, projectId);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "processing" }));
    await t.mutation(api.system.updateFile, {
      internalKey: INTERNAL_KEY, projectId, messageId, fileId: index, content: "changed",
    });
    await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Done" });
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" });
    expect((await t.run((ctx) => ctx.db.get("messages", messageId)))?.status).toBe("completed");

    const args = { internalKey: INTERNAL_KEY, messageId };
    await expect(t.mutation(api.checkpoints.restoreStoppedRun, { ...args, ownerId: BOB })).rejects.toThrow();
    expect(await tree(t, projectId)).not.toEqual(before);
    expect(await t.mutation(api.checkpoints.restoreStoppedRun, { ...args, ownerId: ALICE })).not.toBeNull();
    expect(await tree(t, projectId)).toEqual(before);
  });

  test("stop and undo refuses a non-owner and does nothing without a checkpoint", async () => {
    const { t } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "cancelled" }));
    const before = await tree(t, projectId);
    await expect(t.mutation(api.checkpoints.restoreStoppedRun, {
      internalKey: INTERNAL_KEY, ownerId: BOB, messageId,
    })).rejects.toThrow();
    expect(await t.mutation(api.checkpoints.restoreStoppedRun, {
      internalKey: INTERNAL_KEY, ownerId: ALICE, messageId,
    })).toBeNull();
    expect(await tree(t, projectId)).toEqual(before);
  });

  test("plain Stop fences every file mutation and a different project's message", async () => {
    const { t } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "cancelled" }));
    const before = await tree(t, projectId);
    const args = { internalKey: INTERNAL_KEY, projectId, messageId };
    const writes = [
      () => t.mutation(api.system.createFile, { ...args, name: "late.ts", content: "late" }),
      () => t.mutation(api.system.createFiles, { ...args, files: [{ name: "late.ts", content: "late" }] }),
      () => t.mutation(api.system.createFolder, { ...args, name: "late" }),
      () => t.mutation(api.system.renameFile, { ...args, fileId: index, newName: "late.ts" }),
      () => t.mutation(api.system.deleteFile, { ...args, fileId: index }),
    ];
    for (const write of writes) await expect(write()).rejects.toThrow(/stopped writing/);
    const other = await seedProject(t);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "processing" }));
    await expect(t.mutation(api.system.createFolder, { ...args, projectId: other.projectId, name: "late" }))
      .rejects.toThrow(/stopped writing/);
    expect(await tree(t, projectId)).toEqual(before);
  });

  test("restores adds, edits, deletes and folders in one round-trip", async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, conversationId, index, src, main } = await seedProject(t);
    const before = await tree(t, projectId);
    const messageId = await addRun(t, projectId, conversationId);
    await snapshot(t, projectId, messageId);

    // What an agent run might do: edit, create (in a new folder), delete.
    await t.mutation(api.system.updateFile, { internalKey: INTERNAL_KEY, projectId, fileId: index, content: "<h1>v2</h1>" });
    const lib = await t.mutation(api.system.createFolder, { internalKey: INTERNAL_KEY, projectId, name: "lib" });
    await t.mutation(api.system.createFile, { internalKey: INTERNAL_KEY, projectId, parentId: lib, name: "util.ts", content: "x" });
    await t.mutation(api.system.deleteFile, { internalKey: INTERNAL_KEY, projectId, fileId: src });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await tree(t, projectId)).not.toEqual(before);

    const [checkpoint] = await alice.query(api.checkpoints.list, { projectId });
    expect(checkpoint).toMatchObject({ messageId, label: "Make it blue", fileCount: 3 });
    await alice.mutation(api.checkpoints.restore, { checkpointId: checkpoint._id });

    expect(await tree(t, projectId)).toEqual(before);
    // Unchanged paths keep their ids, so open editor tabs stay valid.
    expect(await t.run((ctx) => ctx.db.get("files", index))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.get("files", main))).toBeNull();
  });

  test("snapshots once per run, so a replayed step keeps the pre-run files", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    const first = await snapshot(t, projectId, messageId);
    await t.mutation(api.system.updateFile, { internalKey: INTERNAL_KEY, projectId, fileId: index, content: "<h1>v2</h1>" });
    expect(await snapshot(t, projectId, messageId)).toBe(first);

    await alice.mutation(api.checkpoints.restore, { checkpointId: first });
    expect((await tree(t, projectId))["index.html"]).toBe("<h1>v1</h1>");
  });

  test("restores a path that turned binary or text, leaving no stray content rows (#412)", async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const scope = { internalKey: INTERNAL_KEY, projectId };
    const blob = () => t.run((ctx) => ctx.storage.store(new Blob(["png"])));
    const logo = await t.mutation(api.system.createBinaryFile, { ...scope, name: "logo.png", storageId: await blob() });
    const before = await tree(t, projectId);
    await snapshot(t, projectId, await addRun(t, projectId, conversationId));

    await t.mutation(api.system.deleteFile, { ...scope, fileId: index });
    await t.mutation(api.system.createBinaryFile, { ...scope, name: "index.html", storageId: await blob() });
    await t.mutation(api.system.deleteFile, { ...scope, fileId: logo });
    await t.mutation(api.system.createFile, { ...scope, name: "logo.png", content: "not a png" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const [checkpoint] = await alice.query(api.checkpoints.list, { projectId });
    await alice.mutation(api.checkpoints.restore, { checkpointId: checkpoint._id });

    expect(await tree(t, projectId)).toEqual(before);
    const { files, rows } = await t.run(async (ctx) => ({
      files: await ctx.db.query("files").collect(),
      rows: await ctx.db.query("fileContents").collect(),
    }));
    // Each text file's text lives in exactly one place (legacy field or row); no row outlives its file.
    const rowFileIds = new Set(rows.map((row) => row.fileId));
    expect(rowFileIds.size).toBe(rows.length);
    for (const file of files) {
      const isText = file.type === "file" && !file.storageId;
      expect(Number(rowFileIds.has(file._id)) + Number(file.content !== undefined)).toBe(isText ? 1 : 0);
      rowFileIds.delete(file._id);
    }
    expect(rowFileIds.size).toBe(0);
  });

  test("bots' runs fill their own places, never the owner's", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const botChat = await t.run(async (ctx) => {
      const botId = await ctx.db.insert("bots", {
        projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy up", model: { modelId: "auto" },
        toolNames: ["editFile"], skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 100,
        enabled: true, consecutiveFailures: 0, updatedAt: 1,
      });
      return ctx.db.insert("conversations", { projectId, title: "Tidy", updatedAt: 1, botId });
    });
    for (let run = 0; run < MAX_CHECKPOINTS_PER_PROJECT; run++) {
      await snapshot(t, projectId, await addRun(t, projectId, conversationId), `mine ${run}`);
    }
    for (let run = 0; run <= MAX_BOT_CHECKPOINTS_PER_PROJECT; run++) {
      await snapshot(t, projectId, await addRun(t, projectId, botChat), `bot ${run}`);
    }
    const labels = async () => (await alice.query(api.checkpoints.list, { projectId })).map(({ label }) => label);
    const full = await labels();
    expect(full.filter((label) => label.startsWith("mine"))).toHaveLength(MAX_CHECKPOINTS_PER_PROJECT);
    expect(full.filter((label) => label.startsWith("bot"))).toHaveLength(MAX_BOT_CHECKPOINTS_PER_PROJECT);
    expect(full).not.toContain("bot 0");

    await snapshot(t, projectId, await addRun(t, projectId, conversationId), "mine again");
    const after = await labels();
    expect(after).not.toContain("mine 0");
    expect(after.filter((label) => label.startsWith("bot"))).toHaveLength(MAX_BOT_CHECKPOINTS_PER_PROJECT);
  });

  test(`keeps the newest ${MAX_CHECKPOINTS_PER_PROJECT} per project`, async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const ids: Id<"checkpoints">[] = [];
    for (let run = 0; run <= MAX_CHECKPOINTS_PER_PROJECT; run++) {
      ids.push(await snapshot(t, projectId, await addRun(t, projectId, conversationId), `run ${run}`));
    }

    const list = await alice.query(api.checkpoints.list, { projectId });
    expect(list).toHaveLength(MAX_CHECKPOINTS_PER_PROJECT);
    expect(list[0].label).toBe(`run ${MAX_CHECKPOINTS_PER_PROJECT}`);
    expect(await t.run((ctx) => ctx.db.get("checkpoints", ids[0]))).toBeNull();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const orphans = await t.run((ctx) =>
      ctx.db
        .query("checkpointFiles")
        .withIndex("by_checkpoint_and_path", (q) => q.eq("checkpointId", ids[0]))
        .collect(),
    );
    expect(orphans).toEqual([]);
  });

  test("counts up within a project, and never uses the number of a deleted one again", async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    // From before numbers: it stays without one.
    await t.run((ctx) => ctx.db.insert("checkpoints", { projectId, label: "old", fileCount: 0 }));
    await snapshot(t, projectId, await addRun(t, projectId, conversationId), "first");
    const second = await snapshot(t, projectId, await addRun(t, projectId, conversationId), "second");
    const versions = async () => (await alice.query(api.checkpoints.list, { projectId })).map(({ version }) => version);
    expect(await versions()).toEqual([2, 1, undefined]);

    await t.run((ctx) => ctx.db.delete("checkpoints", second));
    await snapshot(t, projectId, await addRun(t, projectId, conversationId), "third");
    expect(await versions()).toEqual([3, 1, undefined]);
  });

  test("only the owner can list or restore", async () => {
    const { t, bob } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const checkpointId = await snapshot(t, projectId, await addRun(t, projectId, conversationId));

    await expect(bob.query(api.checkpoints.list, { projectId })).rejects.toThrow(/Unauthorized/);
    await expect(bob.mutation(api.checkpoints.restore, { checkpointId })).rejects.toThrow(/Unauthorized/);
    await expect(t.mutation(api.checkpoints.restore, { checkpointId })).rejects.toThrow(/Unauthorized/);
  });

  test("rejects a snapshot without the internal key or for another project's message", async () => {
    const { t } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const other = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);

    await expect(
      t.mutation(api.system.createProjectCheckpoint, { internalKey: "wrong", projectId, messageId, label: "" }),
    ).rejects.toThrow(/Invalid internal key/);
    await expect(snapshot(t, other.projectId, messageId)).rejects.toThrow(/Message not found/);
  });

  test("refuses to restore while an agent run is in progress", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const checkpointId = await snapshot(t, projectId, await addRun(t, projectId, conversationId));
    await t.run((ctx) =>
      ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "", status: "processing" }),
    );

    await expect(alice.mutation(api.checkpoints.restore, { checkpointId })).rejects.toThrow(/running agent/);
  });

  // A snapshot from before the 2000-file cap is refused whole, never half-restored (#212).
  test("refuses to restore a checkpoint over the file cap and leaves the files alone", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const checkpointId = await snapshot(t, projectId, await addRun(t, projectId, conversationId));
    await t.run(async (ctx) => {
      for (let i = 0; i < 2000; i++) {
        await ctx.db.insert("checkpointFiles", { checkpointId, projectId, path: `extra/${i}.ts`, type: "file", content: "" });
      }
    });
    const before = await tree(t, projectId);

    await expect(alice.mutation(api.checkpoints.restore, { checkpointId })).rejects.toMatchObject({
      data: { code: "LIMIT_EXCEEDED" },
    });
    expect(await tree(t, projectId)).toEqual(before);
  });

  test("keeps a deleted binary file's blob while a checkpoint needs it", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const { fileId, storageId } = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["png"]));
      const fileId = await ctx.db.insert("files", {
        projectId,
        name: "logo.png",
        type: "file",
        storageId,
        updatedAt: Date.now(),
      });
      return { fileId, storageId };
    });
    const checkpointId = await snapshot(t, projectId, await addRun(t, projectId, conversationId));

    await alice.mutation(api.files.deleteFile, { id: fileId });
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull();

    await alice.mutation(api.checkpoints.restore, { checkpointId });
    expect((await tree(t, projectId))["logo.png"]).toBe(storageId);
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull();
  });

  test("project deletion removes its checkpoints", async () => {
    const { t } = setup();
    const { projectId, conversationId } = await seedProject(t);
    await snapshot(t, projectId, await addRun(t, projectId, conversationId));

    await t.run(async (ctx) => {
      while (!(await deleteProjectBatch(ctx, projectId))) {
        // Each call deletes one batch.
      }
    });

    const left = await t.run(async (ctx) => ({
      checkpoints: await ctx.db.query("checkpoints").collect(),
      checkpointFiles: await ctx.db.query("checkpointFiles").collect(),
    }));
    expect(left).toEqual({ checkpoints: [], checkpointFiles: [] });
  });
});

/** A finished tool step, as the agent records it. */
const step = (tool: string, targets: string[], status: "done" | "error" = "done") => ({
  id: `${tool}:${targets.join(",")}`,
  kind: "tool" as const,
  tool,
  targets,
  status,
  startedAt: 0,
});

const setSteps = (t: T, messageId: Id<"messages">, steps: ReturnType<typeof step>[]) =>
  t.run((ctx) => ctx.db.patch("messages", messageId, { steps }));

describe("lineDelta", () => {
  test("counts lines like git diff --stat", () => {
    expect(lineDelta("a\nb\nc\n", "a\nB\nc\n")).toEqual({ additions: 1, deletions: 1 });
    expect(lineDelta("a\nb\n", "a\nb\nc\nd\n")).toEqual({ additions: 2, deletions: 0 });
    expect(lineDelta("a\nb\nc\n", "a\n")).toEqual({ additions: 0, deletions: 2 });
    expect(lineDelta("same\n", "same\n")).toEqual({ additions: 0, deletions: 0 });
    // Added and deleted files.
    expect(lineDelta("", "x\ny\n")).toEqual({ additions: 2, deletions: 0 });
    expect(lineDelta("x\ny", "")).toEqual({ additions: 0, deletions: 2 });
  });
});

describe("run changes (#225)", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  /** A run that edits index.html, adds lib/util.ts and deletes the src folder. */
  async function seedRun() {
    const { t, alice, bob } = setup();
    const seeded = await seedProject(t);
    const { projectId, conversationId, index, src } = seeded;
    const scope = { internalKey: INTERNAL_KEY, projectId };
    const messageId = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, messageId);

    await t.mutation(api.system.updateFile, { ...scope, fileId: index, content: "<h1>v2</h1>" });
    const lib = await t.mutation(api.system.createFolder, { ...scope, name: "lib" });
    await t.mutation(api.system.createFile, { ...scope, parentId: lib, name: "util.ts", content: "a\nb\n" });
    await t.mutation(api.system.deleteFile, { ...scope, fileId: src });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await setSteps(t, messageId, [
      step("readFiles", ["notes.md"]),
      step("updateFile", ["index.html"]),
      step("createFiles", ["lib/util.ts"]),
      step("deleteFiles", ["src"]),
      // A failed write changed nothing.
      step("updateFile", ["notes.md"], "error"),
    ]);
    // A manual edit outside the run's paths.
    await t.mutation(api.system.createFile, { ...scope, name: "notes.md", content: "mine" });
    return { t, alice, bob, ...seeded, scope, messageId, checkpointId };
  }

  test("lists only what the run wrote, with status and line counts", async () => {
    vi.useFakeTimers();
    const { alice, checkpointId } = await seedRun();

    expect(await alice.query(api.checkpoints.listChanges, { checkpointId })).toEqual([
      { path: "index.html", status: "modified", binary: false, tooLarge: false, additions: 1, deletions: 1 },
      { path: "lib/util.ts", status: "added", binary: false, tooLarge: false, additions: 2, deletions: 0 },
      { path: "src/app.ts", status: "deleted", binary: false, tooLarge: false, additions: 0, deletions: 1 },
      { path: "src/main.ts", status: "deleted", binary: false, tooLarge: false, additions: 0, deletions: 1 },
    ]);
    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, path: "index.html" })).toMatchObject({
      before: "<h1>v1</h1>",
      after: "<h1>v2</h1>",
    });
    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, path: "notes.md" })).toBeNull();
  });

  test("a running reply's diff reads its live steps, and the ended run diffs and reverts the same", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, messageId);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "processing" }));
    await t.mutation(api.system.updateFile, { internalKey: INTERNAL_KEY, projectId, fileId: index, content: "<h1>v2</h1>" });
    await t.mutation(api.system.upsertMessageSteps, {
      internalKey: INTERNAL_KEY, messageId, steps: [step("updateFile", ["index.html"])],
    });

    const changes = [{ path: "index.html", status: "modified" }];
    expect(await alice.query(api.checkpoints.listChanges, { checkpointId })).toMatchObject(changes);
    await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Done" });
    expect(await alice.query(api.checkpoints.listChanges, { checkpointId })).toMatchObject(changes);
    await alice.mutation(api.checkpoints.revertFile, { checkpointId, path: "index.html" });
    expect(await tree(t, projectId)).toMatchObject({ "index.html": "<h1>v1</h1>" });
  });

  test("an earlier run diffs against the next run's snapshot, not the live files", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const scope = { internalKey: INTERNAL_KEY, projectId };
    const first = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, first);
    await t.mutation(api.system.updateFile, { ...scope, fileId: index, content: "<h1>v2</h1>" });
    await setSteps(t, first, [step("updateFile", ["index.html"])]);

    const second = await addRun(t, projectId, conversationId);
    await snapshot(t, projectId, second);
    await t.mutation(api.system.updateFile, { ...scope, fileId: index, content: "<h1>v3</h1>" });

    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, path: "index.html" })).toMatchObject({
      before: "<h1>v1</h1>",
      after: "<h1>v2</h1>",
    });
  });

  test("follows a rename and leaves binary and huge files without contents", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId, main } = await seedProject(t);
    const scope = { internalKey: INTERNAL_KEY, projectId };
    const messageId = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, messageId);

    await t.mutation(api.system.renameFile, { ...scope, fileId: main, newName: "entry.ts" });
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["png"])));
    await t.mutation(api.system.createBinaryFile, { ...scope, name: "logo.png", storageId });
    await t.mutation(api.system.createFile, { ...scope, name: "big.txt", content: "x".repeat(MAX_DIFF_CHARS + 1) });
    await setSteps(t, messageId, [
      step("renameFile", ["src/main.ts", "entry.ts"]),
      step("createFiles", ["logo.png", "big.txt"]),
    ]);

    const changes = (await alice.query(api.checkpoints.listChanges, { checkpointId }))!;
    expect(changes.map(({ path, status }) => `${status} ${path}`)).toEqual([
      "added big.txt",
      "added logo.png",
      "added src/entry.ts",
      "deleted src/main.ts",
    ]);
    expect(changes[0]).toEqual({ path: "big.txt", status: "added", binary: false, tooLarge: true });
    expect(changes[1]).toEqual({ path: "logo.png", status: "added", binary: true, tooLarge: false });
    const diff = await alice.query(api.checkpoints.fileDiff, { checkpointId, path: "logo.png" });
    expect(diff).not.toHaveProperty("before");
    expect(diff).not.toHaveProperty("after");
  });

  test("reverts one file and leaves the run's other changes alone", async () => {
    vi.useFakeTimers();
    const { t, alice, checkpointId, projectId } = await seedRun();

    await alice.mutation(api.checkpoints.revertFile, { checkpointId, path: "index.html" });
    expect(await tree(t, projectId)).toEqual({
      "index.html": "<h1>v1</h1>",
      "lib/": null,
      "lib/util.ts": "a\nb\n",
      "notes.md": "mine",
    });

    // A file the run created is deleted; one it deleted comes back with its folder.
    await alice.mutation(api.checkpoints.revertFile, { checkpointId, path: "lib/util.ts" });
    await alice.mutation(api.checkpoints.revertFile, { checkpointId, path: "src/main.ts" });
    expect(await tree(t, projectId)).toEqual({
      "index.html": "<h1>v1</h1>",
      "lib/": null,
      "notes.md": "mine",
      "src/": null,
      "src/main.ts": "console.log(1);",
    });
    expect(
      (await alice.query(api.checkpoints.listChanges, { checkpointId }))!.map(({ path }) => path),
    ).toEqual(["src/app.ts"]);
  });

  test("puts back a binary file's blob", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const scope = { internalKey: INTERNAL_KEY, projectId };
    const blob = () => t.run((ctx) => ctx.storage.store(new Blob(["png"])));
    const original = await blob();
    const logo = await t.mutation(api.system.createBinaryFile, { ...scope, name: "logo.png", storageId: original });
    const messageId = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, messageId);
    await t.mutation(api.system.deleteFile, { ...scope, fileId: logo });
    await t.mutation(api.system.createFile, { ...scope, name: "logo.png", content: "not a png" });
    await setSteps(t, messageId, [step("updateFile", ["logo.png"])]);

    await alice.mutation(api.checkpoints.revertFile, { checkpointId, path: "logo.png" });
    expect((await tree(t, projectId))["logo.png"]).toBe(original);
    // The text the run wrote is gone with it.
    const rows = await t.run((ctx) => ctx.db.query("fileContents").collect());
    expect(rows.map((row) => row.content)).not.toContain("not a png");
  });

  test("refuses to revert a path the run didn't write", async () => {
    vi.useFakeTimers();
    const { t, alice, checkpointId, projectId } = await seedRun();
    const before = await tree(t, projectId);

    // notes.md was made by hand after the run; reverting it would delete it.
    await expect(
      alice.mutation(api.checkpoints.revertFile, { checkpointId, path: "notes.md" }),
    ).rejects.toThrow(/didn't change that file/);
    expect(await tree(t, projectId)).toEqual(before);
  });

  test(`gives no list past ${MAX_DIFF_FILES} files, but still diffs one of them`, async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const big = await t.run(async (ctx) => {
      const folder = await ctx.db.insert("files", { projectId, name: "big", type: "folder", updatedAt: 0 });
      for (let i = 0; i <= MAX_DIFF_FILES; i++) {
        await ctx.db.insert("files", { projectId, parentId: folder, name: `f${i}.ts`, type: "file", content: "x", updatedAt: 0 });
      }
      return folder;
    });
    const messageId = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, messageId);
    await t.mutation(api.system.deleteFile, { internalKey: INTERNAL_KEY, projectId, fileId: big });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await setSteps(t, messageId, [step("deleteFiles", ["big"])]);

    expect(await alice.query(api.checkpoints.listChanges, { checkpointId })).toBeNull();
    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, path: "big/f0.ts" })).toMatchObject({
      status: "deleted",
      before: "x",
      after: "",
    });
  });

  test.each([
    ["the snapshot side", true],
    ["the live side", false],
  ])("gives no list when the changed files hold too much text: %s", async (_name, deleted) => {
    vi.useFakeTimers();
    const t = convexTest({ schema, modules, transactionLimits: true });
    const alice = t.withIdentity({ subject: ALICE });
    const { projectId, conversationId } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, messageId);
    const big = "x".repeat(900 * 1024);
    const folder = await t.run((ctx) => ctx.db.insert("files", { projectId, name: "big", type: "folder", updatedAt: 0 }));
    // Moved in or out by the run; one transaction each, as together they are past the limits.
    for (let i = 0; i < 20; i++) {
      await t.run(async (ctx) => {
        if (deleted) {
          await ctx.db.insert("checkpointFiles", { projectId, checkpointId, path: `big/f${i}.json`, type: "file", content: big });
        } else {
          const fileId = await ctx.db.insert("files", { projectId, parentId: folder, name: `f${i}.json`, type: "file", updatedAt: 0 });
          await ctx.db.insert("fileContents", { fileId, projectId, content: big });
        }
      });
    }
    await setSteps(t, messageId, [step("deleteFiles", ["big"])]);

    expect(await alice.query(api.checkpoints.listChanges, { checkpointId })).toBeNull();
    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, path: "big/f0.json" })).toMatchObject({
      status: deleted ? "deleted" : "added", tooLarge: true,
    });
  });

  test("refuses to revert while an agent run is in progress", async () => {
    vi.useFakeTimers();
    const { t, alice, checkpointId, projectId, conversationId } = await seedRun();
    await t.run((ctx) =>
      ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "", status: "processing" }),
    );

    await expect(
      alice.mutation(api.checkpoints.revertFile, { checkpointId, path: "index.html" }),
    ).rejects.toThrow(/Stop the running agent before reverting/);
    expect((await tree(t, projectId))["index.html"]).toBe("<h1>v2</h1>");
  });

  test("only the owner can list, diff or revert", async () => {
    vi.useFakeTimers();
    const { t, bob, checkpointId } = await seedRun();
    const path = "index.html";

    await expect(bob.query(api.checkpoints.listChanges, { checkpointId })).rejects.toThrow(/Unauthorized/);
    await expect(bob.query(api.checkpoints.fileDiff, { checkpointId, path })).rejects.toThrow(/Unauthorized/);
    await expect(bob.mutation(api.checkpoints.revertFile, { checkpointId, path })).rejects.toThrow(/Unauthorized/);
    await expect(t.query(api.checkpoints.listChanges, { checkpointId })).rejects.toThrow(/Unauthorized/);
  });
});

// #259: restores and explorer deletes can be undone.
describe("undo for restore and delete", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("restore snapshots the current files first, and restoring that snapshot undoes it", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const beforeRun = await tree(t, projectId);
    await snapshot(t, projectId, await addRun(t, projectId, conversationId));

    // A manual edit after the run, which a restore would otherwise lose.
    await alice.mutation(api.files.updateFile, { id: index, content: "<h1>hand edit</h1>" });
    const edited = await tree(t, projectId);

    const [runCheckpoint] = await alice.query(api.checkpoints.list, { projectId });
    const undoId = await alice.mutation(api.checkpoints.restore, { checkpointId: runCheckpoint._id });
    expect(await tree(t, projectId)).toEqual(beforeRun);

    const [newest] = await alice.query(api.checkpoints.list, { projectId });
    expect(newest).toMatchObject({ _id: undoId, label: "Before restore" });
    expect(newest.messageId).toBeUndefined();

    await alice.mutation(api.checkpoints.restore, { checkpointId: undoId });
    expect(await tree(t, projectId)).toEqual(edited);
  });

  describe("the endings of the runs it takes back", () => {
    const wrote = { id: "w", kind: "tool" as const, tool: "writeFiles", targets: ["a.ts"], status: "done" as const, startedAt: 1, endedAt: 2 };
    /** Three runs, each with the ending given: the middle one stopped, the last one only answered. */
    const seedRuns = async () => {
      const { t, alice, bob } = setup();
      const { projectId, conversationId } = await seedProject(t);
      const run = async (fields: Partial<Doc<"messages">>) => {
        const messageId = await addRun(t, projectId, conversationId);
        await snapshot(t, projectId, messageId);
        await t.run((ctx) => ctx.db.patch("messages", messageId, fields));
        const [{ _id }] = await alice.query(api.checkpoints.list, { projectId });
        return { messageId, checkpointId: _id };
      };
      const limited = await run({ steps: [wrote], ending: "step_limit" });
      const stopped = await run({ steps: [{ ...wrote, status: "error" }], status: "cancelled" });
      const answered = await run({ steps: [{ ...wrote, tool: "readFiles" }], ending: "cut_off" });
      const endings = () => t.run(async (ctx) =>
        Promise.all([limited, stopped, answered].map(async ({ messageId }) => (await ctx.db.get("messages", messageId))?.ending ?? null)));
      const restore = (checkpointId: Id<"checkpoints">) => alice.mutation(api.checkpoints.restore, { checkpointId });
      return { t, bob, limited, stopped, endings, restore };
    };
    const BEFORE = ["step_limit", null, "cut_off"];
    const UNDONE = ["undone", "undone", "cut_off"];

    test("are undone from the restored run on, come back with Undo, and go again with the undo of that", async () => {
      const { limited, stopped, endings, restore } = await seedRuns();
      const undo = await restore(stopped.checkpointId);
      expect(await endings()).toEqual(["step_limit", "undone", "cut_off"]);
      await restore(undo);
      expect(await endings()).toEqual(BEFORE);

      const undoAll = await restore(limited.checkpointId);
      expect(await endings()).toEqual(UNDONE);
      const redo = await restore(undoAll);
      expect(await endings()).toEqual(BEFORE);
      await restore(redo);
      expect(await endings()).toEqual(UNDONE);
    });

    test("fit the restored moment, whatever was restored in between", async () => {
      const { limited, stopped, endings, restore } = await seedRuns();
      const undoFirst = await restore(stopped.checkpointId);
      const undoSecond = await restore(limited.checkpointId);
      expect(await endings()).toEqual(UNDONE);
      // Just before the second restore only the stopped run was undone.
      await restore(undoSecond);
      expect(await endings()).toEqual(["step_limit", "undone", "cut_off"]);
      await restore(limited.checkpointId);
      // Before the first one nothing was.
      await restore(undoFirst);
      expect(await endings()).toEqual(BEFORE);
      // And before the stopped run, the first one's work was there.
      await restore(limited.checkpointId);
      await restore(stopped.checkpointId);
      expect(await endings()).toEqual(["step_limit", "undone", "cut_off"]);
    });

    test("Stop and undo marks its run, and another user's restore marks none", async () => {
      const { t, bob, limited, stopped, endings, restore } = await seedRuns();
      await expect(bob.mutation(api.checkpoints.restore, { checkpointId: limited.checkpointId })).rejects.toThrow();
      expect(await endings()).toEqual(BEFORE);
      const undo = await t.mutation(api.checkpoints.restoreStoppedRun, { internalKey: INTERNAL_KEY, ownerId: ALICE, messageId: stopped.messageId });
      expect(await endings()).toEqual(["step_limit", "undone", "cut_off"]);
      await restore(undo!);
      expect(await endings()).toEqual(BEFORE);
    });
  });

  test("restoring the oldest checkpoint at the cap keeps it until the restore is done", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const before = await tree(t, projectId);
    for (let run = 0; run < MAX_CHECKPOINTS_PER_PROJECT; run++) {
      await snapshot(t, projectId, await addRun(t, projectId, conversationId), `run ${run}`);
    }
    const oldest = (await alice.query(api.checkpoints.list, { projectId })).at(-1)!;

    await alice.mutation(api.checkpoints.restore, { checkpointId: oldest._id });
    expect(await tree(t, projectId)).toEqual(before);
  });

  test("deleting a folder snapshots first, and Undo brings it and its children back", async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, src } = await seedProject(t);
    const before = await tree(t, projectId);

    const undoId = await alice.mutation(api.checkpoints.deleteFileWithUndo, { id: src });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(Object.keys(await tree(t, projectId))).toEqual(["index.html"]);
    expect((await alice.query(api.checkpoints.list, { projectId }))[0]).toMatchObject({
      _id: undoId,
      label: "Before deleting src",
    });

    await alice.mutation(api.checkpoints.restore, { checkpointId: undoId! });
    expect(await tree(t, projectId)).toEqual(before);
  });

  test("a project too big to snapshot still deletes, just without an undo", async () => {
    const { t, alice } = setup();
    const { projectId, index } = await seedProject(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_CHECKPOINT_FILES; i++) {
        await ctx.db.insert("files", { projectId, name: `f${i}.txt`, type: "file", updatedAt: 0 });
      }
    });

    expect(await alice.mutation(api.checkpoints.deleteFileWithUndo, { id: index })).toBeNull();
    expect(await t.run((ctx) => ctx.db.get("files", index))).toBeNull();
    expect(await alice.query(api.checkpoints.list, { projectId })).toEqual([]);
  });

  test("only the owner can delete with undo", async () => {
    const { t, bob } = setup();
    const { src } = await seedProject(t);
    await expect(bob.mutation(api.checkpoints.deleteFileWithUndo, { id: src })).rejects.toThrow();
  });
});


describe("project comparison", () => {
  beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY));
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  async function seedComparison() {
    const context = setup();
    const seeded = await seedProject(context.t);
    const { projectId, conversationId } = seeded;
    const messageId = await addRun(context.t, projectId, conversationId);
    const checkpointId = await snapshot(context.t, projectId, messageId);
    return { ...context, ...seeded, messageId, checkpointId, scope: "project" as const };
  }

  test("includes manual A/M/D outside run-written paths, across newer snapshots, and reverts each", async () => {
    const { t, alice, projectId, index, main, checkpointId, scope } = await seedComparison();
    const before = await tree(t, projectId);
    await alice.mutation(api.files.updateFile, { id: index, content: "manual edit" });
    await alice.mutation(api.files.createFile, { projectId, name: "manual.ts", content: "" });
    // A delete creates a newer non-run checkpoint; project scope must still use live state.
    await alice.mutation(api.checkpoints.deleteFileWithUndo, { id: main });
    expect(await alice.query(api.checkpoints.listChanges, { checkpointId })).toEqual([]);
    expect((await alice.query(api.checkpoints.listChanges, { checkpointId, scope }))?.map(({ path, status }) => [path, status])).toEqual([
      ["index.html", "modified"], ["manual.ts", "added"], ["src/main.ts", "deleted"],
    ]);
    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, scope, path: "index.html" })).toMatchObject({ before: "<h1>v1</h1>", after: "manual edit" });
    for (const path of ["index.html", "manual.ts", "src/main.ts"]) {
      await alice.mutation(api.checkpoints.revertFile, { checkpointId, scope, path });
    }
    expect(await tree(t, projectId)).toEqual(before);
    expect(await alice.query(api.checkpoints.listChanges, { checkpointId, scope })).toEqual([]);
  });

  test("ignores folders, reports renames as D+A, and withholds binary/oversize text", async () => {
    const { t, alice, projectId, main, checkpointId, scope } = await seedComparison();
    await alice.mutation(api.files.createFolder, { projectId, name: "empty" });
    await alice.mutation(api.files.renameFile, { id: main, newName: "renamed.ts" });
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["image"])));
    await t.mutation(api.system.createBinaryFile, { internalKey: INTERNAL_KEY, projectId, name: "image.png", storageId });
    await alice.mutation(api.files.createFile, { projectId, name: "huge.txt", content: "x".repeat(MAX_DIFF_CHARS + 1) });
    const changes = await alice.query(api.checkpoints.listChanges, { checkpointId, scope });
    expect(changes?.map(({ path }) => path)).toEqual(["huge.txt", "image.png", "src/main.ts", "src/renamed.ts"]);
    for (const path of ["huge.txt", "image.png"]) {
      const diff = await alice.query(api.checkpoints.fileDiff, { checkpointId, scope, path });
      expect(diff).not.toHaveProperty("before");
      expect(diff).not.toHaveProperty("after");
    }
    await alice.mutation(api.checkpoints.revertFile, { checkpointId, scope, path: "image.png" });
    expect((await tree(t, projectId))["image.png"]).toBeUndefined();
  });

  test("refuses oversized scans whole, but single-file diff/discard stay available", async () => {
    const { t, alice, projectId, index, checkpointId, scope } = await seedComparison();
    await alice.mutation(api.files.updateFile, { id: index, content: "changed" });
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_DIFF_FILES; i++) {
        await ctx.db.insert("files", { projectId, name: `extra-${i}`, type: "file", content: "", updatedAt: Date.now() });
      }
    });
    expect(await alice.query(api.checkpoints.listChanges, { checkpointId, scope })).toBeNull();
    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, scope, path: "index.html" })).toMatchObject({ after: "changed" });
    await alice.mutation(api.checkpoints.revertFile, { checkpointId, scope, path: "index.html" });
    expect(await alice.query(api.checkpoints.fileDiff, { checkpointId, scope, path: "index.html" })).toBeNull();
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_DIFF_FILES; i++) {
        await ctx.db.insert("checkpointFiles", { checkpointId, projectId, path: `old-${i}`, type: "file", content: "" });
      }
    });
    expect(await alice.query(api.checkpoints.listChanges, { checkpointId, scope })).toBeNull();
  });

  test("refuses a comparison past the text byte budget", async () => {
    const { t, alice, projectId, checkpointId, scope } = await seedComparison();
    await t.run(async (ctx) => {
      for (let i = 0; i < 8; i++) {
        const fileId = await ctx.db.insert("files", { projectId, name: `large-${i}`, type: "file", updatedAt: Date.now() });
        await ctx.db.insert("fileContents", { fileId, projectId, content: "x".repeat(600_000) });
      }
    });
    expect(await alice.query(api.checkpoints.listChanges, { checkpointId, scope })).toBeNull();
  });

  test("enforces ownership, signed-in access, running-agent refusal and valid paths", async () => {
    const { t, alice, bob, projectId, conversationId, checkpointId, scope } = await seedComparison();
    const args = { checkpointId, scope, path: "index.html" };
    for (const user of [bob, t]) {
      await expect(user.query(api.checkpoints.listChanges, { checkpointId, scope })).rejects.toThrow(/Unauthorized/);
      await expect(user.query(api.checkpoints.fileDiff, args)).rejects.toThrow(/Unauthorized/);
      await expect(user.mutation(api.checkpoints.revertFile, args)).rejects.toThrow(/Unauthorized/);
    }
    await expect(alice.query(api.checkpoints.fileDiff, { ...args, path: "../secret" })).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    await expect(alice.mutation(api.checkpoints.revertFile, { ...args, path: "a//b" })).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    await t.run((ctx) => ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "", status: "processing" }));
    await expect(alice.mutation(api.checkpoints.revertFile, args)).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  });
});

describe("stale editor saves after checkpoint writes (#581)", () => {
  beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY));
  afterEach(() => vi.unstubAllEnvs());

  test.each(["restore", "run revert", "project discard"] as const)("a queued autosave cannot undo %s", async (operation) => {
    const { t, alice } = setup();
    const { projectId, conversationId, index } = await seedProject(t);
    const messageId = await addRun(t, projectId, conversationId);
    const checkpointId = await snapshot(t, projectId, messageId);
    await t.mutation(api.system.updateFile, {
      internalKey: INTERNAL_KEY, projectId, fileId: index, content: "agent heading",
    });
    if (operation === "restore") {
      await alice.mutation(api.checkpoints.restore, { checkpointId });
    } else {
      if (operation === "run revert") await setSteps(t, messageId, [step("updateFile", ["index.html"])]);
      await alice.mutation(api.checkpoints.revertFile, {
        checkpointId, path: "index.html", ...(operation === "project discard" && { scope: "project" as const }),
      });
    }
    await expect(alice.mutation(api.files.updateFile, {
      id: index, content: "agent heading plus queued edit", expectedContent: "agent heading",
    })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
    expect((await alice.query(api.files.getFile, { id: index }))?.content).toBe("<h1>v1</h1>");
  });
});
