// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  LOST_RUN_MESSAGE,
  LOST_RUN_MS,
} from "../src/features/conversations/agent-steps";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { CASCADE_BATCH_SIZE } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const START = new Date("2026-10-07T12:00:00Z").getTime();
const MINUTE = 60_000;

type Message = Partial<Doc<"messages">>;

/** An assistant message created at START in a fresh project. */
async function seedMessage(t: ReturnType<typeof convexTest>, fields: Message) {
  return await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", {
      name: "Habit tracker",
      ownerId: "user_alice",
      updatedAt: START,
    });
    const conversationId = await ctx.db.insert("conversations", {
      projectId,
      title: "New conversation",
      updatedAt: START,
    });
    return await ctx.db.insert("messages", {
      conversationId,
      projectId,
      role: "assistant",
      content: "",
      ...fields,
    });
  });
}

describe("failLostMessageRuns", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    return convexTest(schema, modules);
  }

  test.each([
    { name: "does not scan a young run", age: LOST_RUN_MS - 1, scanned: 0, status: "processing" },
    { name: "scans and fails a lost run", age: LOST_RUN_MS + 1, scanned: 1, status: "completed" },
  ])("$name", async ({ age, scanned, status }) => {
    const t = setup();
    const messageId = await seedMessage(t, { status: "processing" });

    vi.setSystemTime(START + age);
    const result = await t.mutation(internal.maintenance.failLostMessageRuns, {});

    expect(result).toEqual({ scanned, failed: scanned });
    expect(await t.run((ctx) => ctx.db.get("messages", messageId))).toMatchObject({ status });
  });

  test("fails a run with no progress for LOST_RUN_MS and closes its running steps", async () => {
    const t = setup();
    const messageId = await seedMessage(t, {
      status: "processing",
      steps: [
        { id: "a", kind: "tool", tool: "createFolder", status: "done", startedAt: START, endedAt: START + MINUTE },
        { id: "b", kind: "tool", tool: "createFiles", status: "running", startedAt: START + 2 * MINUTE },
      ],
    });

    vi.setSystemTime(START + 2 * MINUTE + LOST_RUN_MS);
    const result = await t.mutation(internal.maintenance.failLostMessageRuns, {});

    expect(result).toEqual({ scanned: 1, failed: 1 });
    const message = await t.run((ctx) => ctx.db.get("messages", messageId));
    expect(message).toMatchObject({
      status: "completed",
      content: LOST_RUN_MESSAGE,
      completedAt: START + 2 * MINUTE,
    });
    expect(message!.steps![0].status).toBe("done");
    expect(message!.steps![1]).toMatchObject({
      status: "error",
      error: "Interrupted",
      endedAt: START + 2 * MINUTE,
    });
    // The lost run counts as a failed one in the activation events (#339).
    expect(await t.run((ctx) => ctx.db.query("activationEvents").collect())).toMatchObject([
      { name: "run_finished", userId: "user_alice", props: { outcome: "error", firstBuild: true } },
    ]);
  });

  test("leaves a run that recorded progress recently", async () => {
    const t = setup();
    const messageId = await seedMessage(t, {
      status: "processing",
      steps: [
        { id: "a", kind: "tool", tool: "readFiles", status: "running", startedAt: START + 8 * MINUTE },
      ],
    });

    vi.setSystemTime(START + LOST_RUN_MS + MINUTE);
    const result = await t.mutation(internal.maintenance.failLostMessageRuns, {});

    expect(result).toEqual({ scanned: 1, failed: 0 });
    const message = await t.run((ctx) => ctx.db.get("messages", messageId));
    expect(message!.status).toBe("processing");
  });

  test("leaves a run whose live row was just written", async () => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
    const t = setup();
    const messageId = await seedMessage(t, { status: "processing" });
    const upsert = () => t.mutation(api.system.upsertMessageSteps, {
      internalKey: "key", messageId, steps: [{ id: "a", kind: "tool", tool: "readFiles", status: "running", startedAt: START }],
    });
    await upsert();
    vi.setSystemTime(START + LOST_RUN_MS);
    await upsert();

    // The step keeps its first start, so only the row's heartbeat is recent.
    vi.setSystemTime(START + LOST_RUN_MS + MINUTE);
    expect(await t.mutation(internal.maintenance.failLostMessageRuns, {})).toEqual({ scanned: 1, failed: 0 });
    vi.unstubAllEnvs();
  });

  test("fails many lost runs with large steps in several transactions", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const t = convexTest({ schema, modules, transactionLimits: true });
    // About 290 KB: 60 of these are over the 16 MiB one transaction may read.
    const steps = Array.from({ length: 140 }, (_, i) => ({
      id: `${i}`, kind: "thinking" as const, text: "x".repeat(2000), status: "done" as const, startedAt: START,
    }));
    for (let i = 0; i < 60; i++) {
      const messageId = await seedMessage(t, { status: "processing" });
      await t.run(async (ctx) => {
        const { projectId } = (await ctx.db.get("messages", messageId))!;
        await ctx.db.insert("runLive", { messageId, projectId, steps, heartbeatAt: START });
      });
    }

    vi.setSystemTime(START + LOST_RUN_MS + 1);
    await t.mutation(internal.maintenance.failLostMessageRuns, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run((ctx) => ctx.db.query("messages").withIndex("by_status", (q) => q.eq("status", "processing")).first())).toBeNull();
  });

  test("ignores finished and cancelled messages", async () => {
    const t = setup();
    await seedMessage(t, { status: "completed", content: "Done" });
    await seedMessage(t, { status: "cancelled" });

    vi.setSystemTime(START + 2 * LOST_RUN_MS);
    const result = await t.mutation(internal.maintenance.failLostMessageRuns, {});

    expect(result).toEqual({ scanned: 0, failed: 0 });
  });
});

describe("pruneOrphanedProjectConnections", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Walks the whole table with a cursor, not just the first batch (#212).
  test("reaches an orphaned link past the first batch", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    const orphanId = await t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "A", ownerId: "user_alice", updatedAt: START });
      const connection = {
        userId: "user_alice",
        providerId: "github",
        label: "GitHub",
        authMode: "api_key" as const,
        serverUrl: "https://example.com/mcp",
        status: "active" as const,
        credentialRef: "ref",
        kekProvider: "local",
        kekKeyId: "k",
        wrappedDek: "d",
        ciphertext: "c",
        iv: "i",
        authTag: "a",
        maskedPreview: "****",
        scopes: [],
        createdAt: START,
        updatedAt: START,
      };
      const link = (userConnectionId: Id<"userConnections">) =>
        ctx.db.insert("projectConnections", {
          projectId,
          userConnectionId,
          ownerId: "user_alice",
          enabled: true,
          readOnly: true,
          providerScope: {},
          writeApproved: false,
          createdAt: START,
          updatedAt: START,
        });
      const live = await ctx.db.insert("userConnections", connection);
      for (let i = 0; i < 250; i++) await link(live);
      const gone = await ctx.db.insert("userConnections", connection);
      const orphanId = await link(gone);
      await ctx.db.delete("userConnections", gone);
      return orphanId;
    });

    await t.mutation(internal.maintenance.pruneOrphanedProjectConnections, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run((ctx) => ctx.db.get("projectConnections", orphanId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("projectConnections").collect())).toHaveLength(250);
  });
});

describe("pruneUnusedUploads", () => {
  const DAY = 24 * 60 * MINUTE;
  const ALICE = "user_alice";

  afterEach(() => {
    vi.useRealTimers();
  });

  /** `count` blobs uploaded at START in a project; `hold` may point rows at them. */
  async function setup(
    count: number,
    hold?: (ctx: MutationCtx, projectId: Id<"projects">, storageId: Id<"_storage">) => Promise<unknown>,
  ) {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "A", ownerId: ALICE, updatedAt: START });
      const stored: Id<"_storage">[] = [];
      for (let i = 0; i < count; i++) {
        const storageId = await ctx.storage.store(new Blob([`${i}`]));
        stored.push(storageId);
        await hold?.(ctx, projectId, storageId);
      }
      return stored;
    });
    const left = async () => (await t.run((ctx) => ctx.db.system.query("_storage").collect())).map((row) => row._id);
    const prune = async (args: { after?: number } = {}) => {
      const result = await t.mutation(internal.maintenance.pruneUnusedUploads, args);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      return result;
    };
    return { t, ids, left, prune };
  }

  // The fields are listed in schema.test.ts.
  test.each<[string, Parameters<typeof setup>[1]]>([
    ["a project file", (ctx, projectId, storageId) =>
      ctx.db.insert("files", { projectId, name: "a.png", type: "file", storageId, updatedAt: START })],
    ["a checkpoint", async (ctx, projectId, storageId) => {
      const checkpointId = await ctx.db.insert("checkpoints", { projectId, label: "Before", fileCount: 1 });
      await ctx.db.insert("checkpointFiles", { checkpointId, projectId, path: "a.png", type: "file", storageId });
    }],
    ["a chat image, sent or waiting", (ctx, projectId, storageId) =>
      ctx.db.insert("chatImages", { projectId, ownerId: ALICE, storageId })],
    ["a showcase entry, even an unpublished one", (ctx, projectId, storageId) =>
      ctx.db.insert("showcaseProjects", {
        projectId, ownerId: ALICE, ownerName: "Alice", title: "A", description: "", previewImageId: storageId,
        techStack: [], designStyle: [], category: "app", upvotes: 0, downvotes: 0, viewCount: 0, importCount: 0,
        status: "removed", publishedAt: START, updatedAt: START,
      })],
    ["a checkpoint's picture", (ctx, projectId, storageId) =>
      ctx.db.insert("checkpoints", { projectId, label: "Before", fileCount: 0, picture: { storageId, takenAt: START } })],
    ["a picture of the app", (ctx, projectId, storageId) =>
      ctx.db.insert("projectPictures", { projectId, ownerId: ALICE, key: "cover", storageId, takenAt: START })],
    ["a problem report", (ctx, _projectId, storageId) =>
      ctx.db.insert("feedbackReports", { userId: ALICE, message: "Broken", details: {}, pictureId: storageId })],
    ["a pinned page", (ctx, projectId, storageId) =>
      ctx.db.insert("pinnedPages", { projectId, path: "/", state: "ready", pictureId: storageId })],
  ])("keeps the blob of %s", async (_name, hold) => {
    const { ids, left, prune } = await setup(1, hold);
    vi.setSystemTime(START + 2 * DAY);

    expect(await prune()).toEqual({ scanned: 1 });
    expect(await left()).toEqual(ids);
  });

  test("deletes an upload nothing took after a day, not before", async () => {
    const { ids, left, prune } = await setup(1);
    vi.setSystemTime(START + DAY - MINUTE);
    await prune();
    expect(await left()).toEqual(ids);

    vi.setSystemTime(START + DAY + MINUTE);
    await prune();
    expect(await left()).toEqual([]);
  });

  test("goes on past a first batch that is all in use", async () => {
    let held = 0;
    const { ids, left, prune } = await setup(CASCADE_BATCH_SIZE + 1, async (ctx, projectId, storageId) => {
      if (held++ < CASCADE_BATCH_SIZE) await ctx.db.insert("chatImages", { projectId, ownerId: ALICE, storageId });
    });
    vi.setSystemTime(START + 2 * DAY);

    expect(await prune()).toEqual({ scanned: CASCADE_BATCH_SIZE });
    expect(await left()).toEqual(ids.slice(0, CASCADE_BATCH_SIZE));
  });

  test("leaves uploads older than its look-back alone until asked", async () => {
    const { ids, left, prune } = await setup(1);
    vi.setSystemTime(START + 30 * DAY);
    expect(await prune()).toEqual({ scanned: 0 });
    expect(await left()).toEqual(ids);

    await prune({ after: 0 });
    expect(await left()).toEqual([]);
  });
});
