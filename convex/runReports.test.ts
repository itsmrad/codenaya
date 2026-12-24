// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { MAX_REVIEW_RUNS, REPORT_LEASE_MS } from "./runReports";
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
      ownKey: false, startedAt: null, tour, problems: null, runs: 1, modelLabel: "Auto · Small", credits: 3,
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

/** Another finished run of the same project, which rewrote `name` to `after`. */
const addRun = (t: T, projectId: Id<"projects">, name: string, after: string) =>
  t.run(async (ctx) => {
    const conversation = (await ctx.db.query("conversations").first())!;
    const messageId = await ctx.db.insert("messages", {
      projectId, conversationId: conversation._id, role: "assistant", content: "Done.", status: "completed",
      steps: [{ id: "s1", kind: "tool", tool: "updateFile", targets: [name], status: "done", startedAt: 0 }],
    });
    const checkpointId = await ctx.db.insert("checkpoints", { projectId, messageId, label: `Change ${name}`, fileCount: 2 });
    const files = await ctx.db.query("files").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
    for (const file of files) {
      await ctx.db.insert("checkpointFiles", {
        checkpointId, projectId, path: file.name, type: "file", content: file.content,
      });
      if (file.name === name) await ctx.db.patch("files", file._id, { content: after });
    }
    return messageId;
  });

describe("a review by another model", () => {
  const review = { ...server, kind: "review" as const };
  const problems = [{ title: "Crashes when empty", detail: "It reads the first row.", file: "a.ts", line: 3 }];

  const writeReview = async (t: T, messageId: Id<"messages">) => {
    const reportId = (await t.mutation(api.runReports.start, { ...review, messageId }))!;
    await t.mutation(api.runReports.finish, { ...server, reportId, problems, modelLabel: "Other" });
  };
  const paths = async (t: T, messageId: Id<"messages">) =>
    (await t.query(api.runReports.runForServer, { ...review, messageId })).files?.map(({ path }) => path);

  test("reads this run alone, and after a review everything since", async () => {
    const { t, alice } = setup();
    const { projectId, messageId: first } = await seedRun(t);
    for (const name of ["a.ts", "b.ts"]) {
      await t.run((ctx) => ctx.db.insert("files", { projectId, name, type: "file", content: "old", updatedAt: 1 }));
    }
    const second = await addRun(t, projectId, "a.ts", "new");
    const third = await addRun(t, projectId, "b.ts", "new");

    expect(await paths(t, third)).toEqual(["b.ts"]);
    expect((await alice.query(api.runReports.get, { messageId: third, kind: "review" })).runs).toBe(1);

    await writeReview(t, first);
    expect(await paths(t, third)).toEqual(["a.ts", "b.ts"]);
    expect((await alice.query(api.runReports.get, { messageId: third, kind: "review" })).runs).toBe(2);
    expect((await t.query(api.runReports.runForServer, { ...review, messageId: third })).request).toContain("Earlier: Change a.ts");

    await writeReview(t, second);
    expect(await paths(t, third)).toEqual(["b.ts"]);
  });

  test("reads at most the newest runs", async () => {
    const { t, alice } = setup();
    const { projectId, messageId: first } = await seedRun(t);
    await writeReview(t, first);
    let last = first;
    for (let i = 0; i <= MAX_REVIEW_RUNS; i++) last = await addRun(t, projectId, "index.html", `<h1>${i}</h1>`);

    expect((await alice.query(api.runReports.get, { messageId: last, kind: "review" })).runs).toBe(MAX_REVIEW_RUNS);
  });

  test("gets the saved instructions and the project's own file", async () => {
    const { t } = setup();
    const { projectId, messageId } = await seedRun(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("projects", projectId, { instructions: "Always use euros." });
      await ctx.db.insert("files", { projectId, name: "AGENTS.md", type: "file", content: "No default exports.", updatedAt: 1 });
    });

    const { guidance } = await t.query(api.runReports.runForServer, { ...review, messageId });
    expect(guidance).toContain("Always use euros.");
    expect(guidance).toContain("> No default exports.");
    expect((await t.query(api.runReports.runForServer, { ...server, messageId })).guidance).toBe("");
  });

  test("is kept apart from the tour, and remembers what was done with a problem", async () => {
    const { t, alice, bob } = setup();
    const { messageId } = await seedRun(t);
    await writeReview(t, messageId);
    expect(await start(t, messageId)).not.toBeNull();

    const state = async () => (await alice.query(api.runReports.get, { messageId, kind: "review" })).problems?.[0].state;
    await alice.mutation(api.runReports.setProblemState, { messageId, index: 0, state: "not_important" });
    expect(await state()).toBe("not_important");
    await alice.mutation(api.runReports.setProblemState, { messageId, index: 0 });
    expect(await state()).toBeUndefined();

    await expect(alice.mutation(api.runReports.setProblemState, { messageId, index: 1, state: "sent" })).rejects.toThrow(/not found/);
    await expect(bob.mutation(api.runReports.setProblemState, { messageId, index: 0, state: "sent" })).rejects.toThrow(/Unauthorized/);
  });

  test("no problems is a finished review too", async () => {
    const { t } = setup();
    const { messageId } = await seedRun(t);
    const reportId = (await t.mutation(api.runReports.start, { ...review, messageId }))!;
    await t.mutation(api.runReports.finish, { ...server, reportId, problems: [], modelLabel: "Other" });

    expect((await t.query(api.runReports.runForServer, { ...review, messageId })).done).toBe(true);
    expect(await t.mutation(api.runReports.start, { ...review, messageId })).toBeNull();
  });
});
