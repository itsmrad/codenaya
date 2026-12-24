// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_PUSH_RUNS } from "./githubSync";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";

function setup() {
  const t = convexTest(schema, modules);
  return { t, alice: t.withIdentity({ subject: ALICE }), bob: t.withIdentity({ subject: "user_bob" }) };
}

type T = ReturnType<typeof setup>["t"];

async function seedProject(t: T) {
  return await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: Date.now() });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: Date.now() });
    await ctx.db.insert("files", { projectId, name: "index.html", type: "file", content: "<h1>v1</h1>", updatedAt: Date.now() });
    return { projectId, conversationId };
  });
}

/** An agent run one second after the previous one, with its pre-run checkpoint. */
async function addRun(
  t: T,
  ids: { projectId: Id<"projects">; conversationId: Id<"conversations"> },
  opts: { prompt: string; status?: "completed" | "cancelled" | "processing"; plan?: boolean },
) {
  vi.advanceTimersByTime(1000);
  const messageId = await t.run((ctx) =>
    ctx.db.insert("messages", {
      ...ids,
      role: "assistant",
      content: `Did: ${opts.prompt}`,
      status: opts.status ?? "completed",
      ...(opts.plan ? { mode: "plan" as const } : {}),
    }),
  );
  await t.mutation(api.system.createProjectCheckpoint, {
    internalKey: INTERNAL_KEY,
    projectId: ids.projectId,
    messageId,
    label: opts.prompt,
  });
  return messageId;
}

const link = (t: T, projectId: Id<"projects">, lastSyncedAt: number) =>
  t.mutation(api.system.setGithubSync, {
    internalKey: INTERNAL_KEY,
    projectId,
    githubSync: { repo: "octocat/app", branch: "main", lastSyncedSha: "s0", lastSyncedAt },
  });

describe("GitHub sync state (#343)", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("counts only finished, file-writing runs since the last sync", async () => {
    const { t, alice } = setup();
    const ids = await seedProject(t);
    expect(await alice.query(api.githubSync.unpushedRuns, { projectId: ids.projectId })).toBeNull();

    await addRun(t, ids, { prompt: "already exported" });
    await link(t, ids.projectId, Date.now());
    const first = await addRun(t, ids, { prompt: "make it blue" });
    await addRun(t, ids, { prompt: "just planning", plan: true });
    await addRun(t, ids, { prompt: "still running", status: "processing" });
    const stopped = await addRun(t, ids, { prompt: "stopped halfway", status: "cancelled" });

    expect(await alice.query(api.githubSync.unpushedRuns, { projectId: ids.projectId })).toEqual({
      count: 2,
      more: false,
      // "still running" holds the push back.
      running: true,
    });

    const plan = await t.query(api.system.getGithubPushPlan, {
      internalKey: INTERNAL_KEY,
      projectId: ids.projectId,
    });
    expect(plan?.runs).toMatchObject([
      { messageId: first, prompt: "make it blue", summary: "Did: make it blue", checkpointId: expect.any(String) },
      { messageId: stopped, prompt: "stopped halfway" },
    ]);
  });

  test("leaves out a bot's run that could change nothing, so the others still get a commit each", async () => {
    const { t } = setup();
    const ids = await seedProject(t);
    await link(t, ids.projectId, Date.now());
    const first = await addRun(t, ids, { prompt: "make it blue" });
    await t.run(async (ctx) => {
      const botId = await ctx.db.insert("bots", {
        projectId: ids.projectId, ownerId: ALICE, name: "Reader", instructions: "Read", model: { modelId: "auto" },
        toolNames: ["readFiles"], skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 100,
        enabled: true, consecutiveFailures: 0, updatedAt: 1,
      });
      const conversationId = await ctx.db.insert("conversations", { projectId: ids.projectId, title: "Reader", updatedAt: 1, botId });
      await ctx.db.insert("messages", {
        projectId: ids.projectId, conversationId, role: "assistant", content: "All fine", status: "completed",
      });
    });
    const second = await addRun(t, ids, { prompt: "make it red" });

    const plan = await t.query(api.system.getGithubPushPlan, { internalKey: INTERNAL_KEY, projectId: ids.projectId });
    expect(plan?.runs.map(({ messageId }) => messageId)).toEqual([first, second]);
  });

  test("leaves out replaced runs, though a pull still sees that they wrote files", async () => {
    const { t, alice } = setup();
    const ids = await seedProject(t);
    await link(t, ids.projectId, Date.now());
    const checkpointId = await t.mutation(api.githubSync.createPullCheckpoint, {
      internalKey: INTERNAL_KEY, projectId: ids.projectId, label: "Before pull",
    });
    const replaced = await addRun(t, ids, { prompt: "make it blue" });
    await t.run((ctx) => ctx.db.patch("messages", replaced, { replacedAt: Date.now() }));

    await expect(t.mutation(api.githubSync.applyPulledFiles, {
      internalKey: INTERNAL_KEY, projectId: ids.projectId, checkpointId, entries: [],
    })).rejects.toThrow("The project changed during the pull");

    const kept = await addRun(t, ids, { prompt: "make it green" });
    expect(await alice.query(api.githubSync.unpushedRuns, { projectId: ids.projectId })).toMatchObject({ count: 1 });
    const plan = await t.query(api.system.getGithubPushPlan, { internalKey: INTERNAL_KEY, projectId: ids.projectId });
    expect(plan?.runs.map(({ messageId }) => messageId)).toEqual([kept]);
  });

  test("says when there are more runs than one push commits one by one", async () => {
    const { t, alice } = setup();
    const ids = await seedProject(t);
    await link(t, ids.projectId, Date.now());
    for (let i = 0; i <= MAX_PUSH_RUNS; i++) {
      await t.run((ctx) =>
        ctx.db.insert("messages", { ...ids, role: "assistant", content: "", status: "completed" }),
      );
    }

    expect(await alice.query(api.githubSync.unpushedRuns, { projectId: ids.projectId })).toEqual({
      count: MAX_PUSH_RUNS,
      more: true,
      running: false,
    });
  });

  test("a diverged push counts from the sync branch, and resetting the export keeps the link", async () => {
    const { t, alice } = setup();
    const ids = await seedProject(t);
    await link(t, ids.projectId, Date.now());
    await addRun(t, ids, { prompt: "on the sync branch" });
    await t.mutation(api.system.setGithubSync, {
      internalKey: INTERNAL_KEY,
      projectId: ids.projectId,
      githubSync: {
        repo: "octocat/app",
        branch: "main",
        lastSyncedSha: "s0",
        lastSyncedAt: 0,
        syncBranchSha: "s1",
        syncBranchAt: Date.now(),
      },
    });
    await t.mutation(api.system.updateExportStatus, { internalKey: INTERNAL_KEY, projectId: ids.projectId });

    expect(await alice.query(api.githubSync.unpushedRuns, { projectId: ids.projectId })).toEqual({
      count: 0,
      more: false,
      running: false,
    });
  });

  test("moves the sync point only from the value the caller read", async () => {
    const { t } = setup();
    const { projectId } = await seedProject(t);
    await link(t, projectId, 1);
    const at = (lastSyncedSha: string) => ({ repo: "octocat/app", branch: "main", lastSyncedSha, lastSyncedAt: 1 });
    const move = (to: string, expected: object) =>
      t.mutation(api.system.setGithubSync, {
        internalKey: INTERNAL_KEY,
        projectId,
        githubSync: at(to),
        expected: expected as ReturnType<typeof at>,
      });

    // Key order is not a difference.
    await move("s1", { lastSyncedAt: 1, lastSyncedSha: "s0", branch: "main", repo: "octocat/app" });
    for (const stale of [at("s0"), { ...at("s1"), syncBranchSha: "x" }]) {
      await expect(move("s2", stale)).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    }
    expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.githubSync).toEqual(at("s1"));
  });

  test("stores why a GitHub job failed until the next status", async () => {
    const { t } = setup();
    const { projectId } = await seedProject(t);
    const status = (args: { status?: "failed" | "exporting"; error?: string }) =>
      t.mutation(api.system.updateExportStatus, { internalKey: INTERNAL_KEY, projectId, ...args });
    const exportError = () => t.run(async (ctx) => (await ctx.db.get("projects", projectId))?.exportError);

    await status({ status: "failed", error: "Merge its pull request" });
    expect(await exportError()).toBe("Merge its pull request");
    await status({ status: "exporting" });
    expect(await exportError()).toBeNull();
  });

  test("only the owner sees the count", async () => {
    const { t, bob } = setup();
    const ids = await seedProject(t);
    await link(t, ids.projectId, 0);

    await expect(bob.query(api.githubSync.unpushedRuns, { projectId: ids.projectId })).rejects.toThrow();
  });

  test("reads a checkpoint's files only through its own project", async () => {
    const { t } = setup();
    const ids = await seedProject(t);
    const other = await seedProject(t);
    const messageId = await addRun(t, ids, { prompt: "snapshot" });
    const checkpointId = await t.run(async (ctx) =>
      (await ctx.db.query("checkpoints").withIndex("by_message", (q) => q.eq("messageId", messageId)).first())!._id,
    );

    expect(
      await t.query(api.system.getCheckpointFilesWithUrls, {
        internalKey: INTERNAL_KEY,
        projectId: ids.projectId,
        checkpointId,
      }),
    ).toEqual([{ path: "index.html", type: "file", content: "<h1>v1</h1>", storageUrl: null }]);
    await expect(
      t.query(api.system.getCheckpointFilesWithUrls, {
        internalKey: INTERNAL_KEY,
        projectId: other.projectId,
        checkpointId,
      }),
    ).rejects.toThrow("Checkpoint not found");
  });
});

describe("fixing failed checks by itself", () => {
  beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY));
  afterEach(() => vi.unstubAllEnvs());
  const setting = async (t: T, projectId: Id<"projects">) =>
    (await t.run((ctx) => ctx.db.get("projects", projectId)))?.fixFailedChecks;

  test("is off until the owner turns it on, and nobody else can", async () => {
    const { t, alice, bob } = setup();
    const { projectId } = await seedProject(t);
    expect(await setting(t, projectId)).toBeUndefined();
    await expect(bob.mutation(api.githubSync.setFixFailedChecks, { projectId, tries: 2 })).rejects.toThrow();
    await expect(t.mutation(api.githubSync.setFixFailedChecks, { projectId, tries: 2 })).rejects.toThrow();
    expect(await setting(t, projectId)).toBeUndefined();

    await alice.mutation(api.githubSync.setFixFailedChecks, { projectId, tries: 2 });
    expect(await setting(t, projectId)).toEqual({ tries: 2 });
    await alice.mutation(api.githubSync.setFixFailedChecks, { projectId, tries: 0 });
    expect(await setting(t, projectId)).toBeUndefined();
  });

  test("a note doesn't turn it on again, and the server functions need the key", async () => {
    const { t, alice } = setup();
    const { projectId, conversationId } = await seedProject(t);
    const args = { internalKey: INTERNAL_KEY, projectId, note: "Fixed" };
    await t.mutation(api.githubSync.noteFixFailedChecks, args);
    expect(await setting(t, projectId)).toBeUndefined();
    await alice.mutation(api.githubSync.setFixFailedChecks, { projectId, tries: 1 });
    await t.mutation(api.githubSync.noteFixFailedChecks, args);
    expect(await setting(t, projectId)).toEqual({ tries: 1, note: "Fixed" });

    expect(await t.query(api.githubSync.fixContext, { internalKey: INTERNAL_KEY, projectId })).toEqual({
      runs: [], running: false, conversationId,
    });
    // A newer chat that was put away is passed over.
    await t.run((ctx) => ctx.db.insert("conversations", { projectId, title: "Old", updatedAt: 1, archivedAt: 1 }));
    expect(await t.query(api.githubSync.fixContext, { internalKey: INTERNAL_KEY, projectId })).toMatchObject({ conversationId });
    // So is a lead chat, whose runs only plan.
    await t.run((ctx) => ctx.db.insert("conversations", {
      projectId, title: "Lead", updatedAt: 1, lead: { maxChats: 2, started: 0, maxCredits: 10, creditsUsed: 0 },
    }));
    expect(await t.query(api.githubSync.fixContext, { internalKey: INTERNAL_KEY, projectId })).toMatchObject({ conversationId });
    await expect(alice.query(api.githubSync.fixContext, { internalKey: "wrong", projectId })).rejects.toThrow();
    await expect(alice.mutation(api.githubSync.noteFixFailedChecks, { ...args, internalKey: "wrong" })).rejects.toThrow();
  });
});
