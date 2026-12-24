// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { REPORT_LEASE_MS } from "./runReports";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const NOW = Date.UTC(2026, 9, 29, 10);

const setup = () => {
  const t = convexTest(schema, modules);
  return { t, alice: t.withIdentity({ subject: ALICE }), bob: t.withIdentity({ subject: BOB }) };
};
type T = ReturnType<typeof setup>["t"];

/** Alice asked for a change, and a finished run rewrote index.html. */
const seedRun = (t: T, status: "completed" | "processing" = "completed") =>
  t.run(async (ctx) => {
    await ctx.db.insert("users", { clerkUserId: ALICE, updatedAt: 1 });
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    await ctx.db.insert("messages", { projectId, conversationId, role: "user", content: "Make it blue" });
    const messageId = await ctx.db.insert("messages", {
      projectId, conversationId, role: "assistant", content: "It is blue now.", status,
      steps: [{ id: "s1", kind: "tool", tool: "updateFile", targets: ["index.html"], status: "done", startedAt: 0 }],
    });
    const checkpointId = await ctx.db.insert("checkpoints", { projectId, messageId, label: "Make it blue", fileCount: 1 });
    await ctx.db.insert("checkpointFiles", {
      checkpointId, projectId, path: "index.html", type: "file", content: "<h1>red</h1>",
    });
    await ctx.db.insert("files", { projectId, name: "index.html", type: "file", content: "<h1>blue</h1>", updatedAt: 1 });
    return { projectId, messageId, checkpointId };
  });

const tour = {
  summary: "The title is blue.",
  groups: [{ title: "Title", what: "Its color", why: "You asked", files: ["index.html"] }],
  tryOut: ["Open the page"],
};

const server = { internalKey: INTERNAL_KEY, userId: ALICE };
const start = (t: T, messageId: Id<"messages">) => t.mutation(api.runReports.start, { ...server, messageId });
const used = async (t: T) =>
  (await t.query(api.credits.getForServer, { internalKey: INTERNAL_KEY, userId: ALICE }))?.periodUsed ?? 0;

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("runReports", () => {
  test("gives the server the request, the reply and the changed lines", async () => {
    const { t } = setup();
    const { messageId } = await seedRun(t);

    const run = await t.query(api.runReports.runForServer, { ...server, messageId });

    expect(run).toMatchObject({ done: false, runModel: null, request: "Make it blue", reply: "It is blue now." });
    expect(run.files).toEqual([
      { path: "index.html", status: "modified", patch: "@@ line 1 @@\n-<h1>red</h1>\n+<h1>blue</h1>" },
    ]);
  });

  test("has no files once the run's checkpoint is gone", async () => {
    const { t } = setup();
    const { messageId, checkpointId } = await seedRun(t);
    await t.run((ctx) => ctx.db.delete("checkpoints", checkpointId));

    expect((await t.query(api.runReports.runForServer, { ...server, messageId })).files).toBeNull();
  });

  test("saves the tour once and charges for it once", async () => {
    const { t, alice } = setup();
    const { messageId } = await seedRun(t);

    const reportId = (await start(t, messageId))!;
    // A second click while it is written, and one after.
    expect(await start(t, messageId)).toBeNull();
    expect(await alice.query(api.runReports.get, { messageId })).toMatchObject({ startedAt: NOW, tour: null });

    const done = { ...server, reportId, tour, modelLabel: "Auto · Small", charge: { modelId: "small", costUsd: 0.02 } };
    await t.mutation(api.runReports.finish, done);
    await t.mutation(api.runReports.finish, done);

    expect(await start(t, messageId)).toBeNull();
    expect(await used(t)).toBe(3);
    expect(await alice.query(api.runReports.get, { messageId })).toEqual({
      ownKey: false, startedAt: null, tour, modelLabel: "Auto · Small", credits: 3,
    });
  });

  test("a failed answer is charged, and makes room for another try", async () => {
    const { t } = setup();
    const { messageId } = await seedRun(t);

    const reportId = (await start(t, messageId))!;
    await t.mutation(api.runReports.finish, {
      ...server, reportId, modelLabel: "Small", charge: { modelId: "small", costUsd: 0.02 },
    });

    expect(await used(t)).toBe(3);
    expect(await start(t, messageId)).not.toBeNull();
  });

  test("a report that was lost can be started again after its time", async () => {
    const { t } = setup();
    const { messageId } = await seedRun(t);
    const lost = await start(t, messageId);

    vi.setSystemTime(NOW + REPORT_LEASE_MS - 1);
    expect(await start(t, messageId)).toBeNull();
    vi.setSystemTime(NOW + REPORT_LEASE_MS);
    const next = await start(t, messageId);

    expect(next).not.toBeNull();
    expect(next).not.toBe(lost);
    expect(await t.run((ctx) => ctx.db.query("runReports").collect())).toHaveLength(1);
  });

  test("another user is refused, and so is a call without the server's key", async () => {
    const { t, bob } = setup();
    const { messageId } = await seedRun(t);
    const asBob = { internalKey: INTERNAL_KEY, userId: BOB, messageId };

    await expect(bob.query(api.runReports.get, { messageId })).rejects.toThrow(/Unauthorized/);
    await expect(t.query(api.runReports.get, { messageId })).rejects.toThrow();
    await expect(t.query(api.runReports.runForServer, asBob)).rejects.toThrow(/Unauthorized/);
    await expect(t.mutation(api.runReports.start, asBob)).rejects.toThrow(/Unauthorized/);
    await expect(t.mutation(api.runReports.start, { ...server, internalKey: "wrong", messageId })).rejects.toThrow();
  });

  test("a run that is still going has no report", async () => {
    const { t } = setup();
    const { messageId } = await seedRun(t, "processing");

    await expect(start(t, messageId)).rejects.toThrow(/hasn't finished/);
  });
});
