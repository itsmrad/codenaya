// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { MAX_CHECKPOINTS_PER_PROJECT } from "./checkpoints";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
/** 20 rows of ~900 KB are over a transaction's 16 MiB read limit. */
const BIG = "x".repeat(900 * 1024);
const HEAVY_ROWS = 20;

function setup() {
  // Real per-transaction limits, so a batch that would overflow them fails here.
  const t = convexTest({ schema, modules, transactionLimits: true });
  return { t, alice: t.withIdentity({ subject: ALICE }) };
}

type T = ReturnType<typeof setup>["t"];

const seedProject = (t: T) =>
  t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 0 });
    const folderId = await ctx.db.insert("files", { projectId, name: "data", type: "folder", updatedAt: 0 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 0 });
    const messageId = await ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "" });
    const checkpointId = await ctx.db.insert("checkpoints", { projectId, label: "Before", fileCount: HEAVY_ROWS });
    return { projectId, folderId, conversationId, messageId, checkpointId };
  });
type Seed = Awaited<ReturnType<typeof seedProject>>;

/** One transaction per row: together they are past the write limit too. */
async function seedMany(t: T, insert: (ctx: MutationCtx, i: number) => Promise<unknown>) {
  for (let i = 0; i < HEAVY_ROWS; i++) await t.run((ctx) => insert(ctx, i));
}

const file = (projectId: Id<"projects">, parentId: Id<"files">, i: number) =>
  ({ projectId, parentId, name: `big${i}.json`, type: "file" as const, updatedAt: 0 });

const seedContentFiles = (t: T, { projectId, folderId }: Seed) =>
  seedMany(t, async (ctx, i) => {
    const fileId = await ctx.db.insert("files", file(projectId, folderId, i));
    await ctx.db.insert("fileContents", { fileId, projectId, content: BIG });
  });

/** Every table whose rows can be large enough to overflow one batch. */
const HEAVY: Partial<Record<TableNames, (t: T, seed: Seed) => Promise<void>>> = {
  fileContents: seedContentFiles,
  // Written before the content split (ADR 0008): the text is on the file.
  files: (t, { projectId, folderId }) =>
    seedMany(t, (ctx, i) => ctx.db.insert("files", { ...file(projectId, folderId, i), content: BIG })),
  checkpointFiles: (t, { projectId, checkpointId }) =>
    seedMany(t, (ctx, i) =>
      ctx.db.insert("checkpointFiles", { projectId, checkpointId, path: `big${i}.json`, type: "file", content: BIG })),
  messages: (t, { projectId, conversationId }) =>
    seedMany(t, (ctx) => ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: BIG })),
  runLive: (t, { projectId, messageId }) =>
    seedMany(t, (ctx) =>
      ctx.db.insert("runLive", {
        projectId, messageId, heartbeatAt: 0,
        steps: [{ id: "think", kind: "thinking", text: BIG, status: "done", startedAt: 0 }],
      })),
  runText: (t, { projectId, messageId }) =>
    seedMany(t, (ctx) =>
      ctx.db.insert("runText", { projectId, messageId, turn: 1, attempt: 0, start: 0, text: BIG, updatedAt: 0 })),
  agentTasks: (t, { projectId, messageId }) =>
    seedMany(t, (ctx, i) =>
      ctx.db.insert("agentTasks", {
        projectId, messageId, taskId: `task${i}`, role: "worker", title: "Task", brief: "", ownedPaths: [],
        modelId: "model", model: "model", status: "done", steps: [], summary: BIG, updatedAt: 0,
      })),
};

const rows = (t: T, table: TableNames) =>
  t.run(async (ctx) => {
    let count = 0;
    // One at a time: collecting them would overflow the test's own read limit.
    for await (const _row of ctx.db.query(table)) count++;
    return count;
  });

describe("deletes of rows that carry large text", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  test.each(Object.keys(HEAVY) as (keyof typeof HEAVY)[])("project deletion finishes with large %s", async (table) => {
    const { t, alice } = setup();
    const seed = await seedProject(t);
    await HEAVY[table]!(t, seed);

    await alice.mutation(api.projects.remove, { id: seed.projectId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run((ctx) => ctx.db.get("projects", seed.projectId))).toBeNull();
  });

  test("folder deletion removes large files and their text", async () => {
    const { t, alice } = setup();
    const seed = await seedProject(t);
    await seedContentFiles(t, seed);

    await alice.mutation(api.files.deleteFile, { id: seed.folderId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await rows(t, "files")).toBe(0);
    // Each row is ~900 KB, so count without reading them all in one transaction.
    expect(await t.run((ctx) => ctx.db.query("fileContents").first())).toBeNull();
  });

  test.each(["fileContents", "files"] as const)("import cleanup finishes with large %s", async (table) => {
    const { t } = setup();
    const seed = await seedProject(t);
    await HEAVY[table]!(t, seed);

    let done = false;
    for (let calls = 0; !done && calls < 20; calls++) {
      ({ done } = await t.mutation(api.system.cleanup, { internalKey: INTERNAL_KEY, projectId: seed.projectId }));
    }

    expect(done).toBe(true);
    expect(await t.run((ctx) => ctx.db.query("files").first())).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("fileContents").first())).toBeNull();
  });

  // The save reads the project (7 MiB) and the secret scan (4 MiB), so a replaced
  // or pruned snapshot (7 MiB more) must not be read in the same transaction.
  test.each([
    ["only the shared snapshot", 0],
    ["every checkpoint slot taken", MAX_CHECKPOINTS_PER_PROJECT],
  ])("updates the shared snapshot of a 7 MiB project: %s", async (_name, checkpoints) => {
    const { t, alice } = setup();
    const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 0 }));
    const FILES = 8;
    for (let i = 0; i < FILES; i++) {
      await t.run(async (ctx) => {
        const fileId = await ctx.db.insert("files", { projectId, name: `big${i}.json`, type: "file", updatedAt: 0 });
        await ctx.db.insert("fileContents", { fileId, projectId, content: BIG });
      });
    }
    const share = { projectId, mode: "snapshot" as const, minutes: 0 as const, acceptedFindings: { ids: [], tooLarge: true } };
    const shared = () => t.run(async (ctx) => (await ctx.db.get("projects", projectId))!.shareCheckpointId!);
    const filesOf = (checkpointId: Id<"checkpoints">) =>
      t.run(async (ctx) => {
        let count = 0;
        for await (const _row of ctx.db.query("checkpointFiles")
          .withIndex("by_checkpoint_and_path", (q) => q.eq("checkpointId", checkpointId))) count++;
        return count;
      });
    await alice.mutation(api.projects.configureShare, share);
    const old = await shared();
    const stale: Id<"checkpoints">[] = [];
    for (let i = 0; i < checkpoints; i++) {
      stale.push(await t.run((ctx) => ctx.db.insert("checkpoints", { projectId, label: `run ${i}`, fileCount: 0 })));
    }
    for (let i = 0; stale[0] && i < FILES; i++) {
      await t.run((ctx) => ctx.db.insert("checkpointFiles", {
        projectId, checkpointId: stale[0], path: `big${i}.json`, type: "file", content: BIG,
      }));
    }

    await alice.mutation(api.projects.configureShare, { ...share, updateSnapshot: true });

    // Unreachable at once, before its files are gone.
    const next = await shared();
    expect(next).not.toBe(old);
    expect(await t.run((ctx) => ctx.db.get("checkpoints", old))).toBeNull();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await filesOf(old)).toBe(0);
    if (stale[0]) expect(await filesOf(stale[0])).toBe(0);
    expect(await filesOf(next)).toBe(FILES);
  });

  test("a file can be deleted, replaced and refused for transfer in a project with more text than one read holds", async () => {
    const { t, alice } = setup();
    const seed = await seedProject(t);
    await seedContentFiles(t, seed);
    const name = "notes.txt";
    const add = () => t.run(async (ctx) => {
      const fileId = await ctx.db.insert("files", { projectId: seed.projectId, name, type: "file", updatedAt: 0 });
      await ctx.db.insert("fileContents", { fileId, projectId: seed.projectId, content: "old" });
      return fileId;
    });

    // Too big for a checkpoint, so without an undo.
    const deleted = await add();
    expect(await alice.mutation(api.checkpoints.deleteFileWithUndo, { id: deleted })).toBeNull();
    expect(await t.run((ctx) => ctx.db.get("files", deleted))).toBeNull();

    const kept = await add();
    const replace = async (withoutUndo?: boolean) => {
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["new"])));
      return await alice.mutation(internal.fileUploads.commitUpload, {
        projectId: seed.projectId, name, storageId, content: "new", onConflict: "replace", withoutUndo,
      });
    };
    expect(await replace()).toEqual({ status: "conflict", name, canUndo: false });
    expect(await replace(true)).toMatchObject({ status: "saved", fileId: kept, undoCheckpointId: null });

    await expect(t.query(api.files.getTransferFiles, { internalKey: INTERNAL_KEY, projectId: seed.projectId }))
      .rejects.toMatchObject({ data: { code: "LIMIT_EXCEEDED" } });
  });

  test("the daily audit prune clears more than one batch", async () => {
    const { t } = setup();
    const { projectId } = await seedProject(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 450; i++) {
        await ctx.db.insert("mcpToolAuditLog", {
          projectId, ownerId: ALICE, providerId: "p", toolName: "t", status: "ok",
          argsDigest: "", durationMs: 1, createdAt: 0,
        });
      }
    });
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));

    await t.mutation(internal.maintenance.pruneMcpAuditLog, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await rows(t, "mcpToolAuditLog")).toBe(0);
  });
});
