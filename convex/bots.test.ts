// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  DEDUPE_KEY_MAX_LENGTH,
  FAILURES_TO_DISABLE,
  MAX_BOTS_PER_PROJECT,
  MAX_PARALLEL_RUNS_PER_OWNER,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_RUNS_PER_CHAIN,
  RUN_ERROR_MAX_LENGTH,
} from "../src/features/bots/limits";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const NOON = Date.UTC(2026, 11, 23, 12);
const DAY_MS = 24 * 60 * 60 * 1000;

const setup = () => {
  const t = convexTest(schema, modules);
  return { t, alice: t.withIdentity({ subject: ALICE }), bob: t.withIdentity({ subject: BOB }) };
};
type T = ReturnType<typeof setup>["t"];

const code = (expected: string) => ({ data: { code: expected } });

const FIELDS = {
  name: "Tidy",
  instructions: "Tidy up the code",
  model: { modelId: "auto" },
  toolNames: ["readFiles", "editFile"],
  skillKeys: [] as string[],
  connectionIds: [] as Id<"projectConnections">[],
  creditsPerRun: 5,
  creditsPerDay: 1_000,
  enabled: true,
};

const addProject = (t: T, ownerId = ALICE) =>
  t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 }));

/** A bot in a project of its own. */
const addBot = async (t: T, ownerId = ALICE, fields: Partial<typeof FIELDS> = {}) => {
  const projectId = await addProject(t, ownerId);
  const botId = await t
    .withIdentity({ subject: ownerId })
    .mutation(api.bots.create, { projectId, ...FIELDS, ...fields });
  return { projectId, botId };
};

let nextKey = 0;
const admit = (
  t: T,
  botId: Id<"bots">,
  rest: { ownerId?: string; dedupeKey?: string; parentRunId?: Id<"botRuns"> } = {},
) =>
  t.mutation(api.botRuns.admitBotRun, {
    internalKey: INTERNAL_KEY,
    botId,
    ownerId: ALICE,
    dedupeKey: `key-${nextKey++}`,
    ...rest,
  });

/** Admits a run that must be allowed. */
const start = async (t: T, botId: Id<"bots">, rest: Parameters<typeof admit>[2] = {}) => {
  const result = await admit(t, botId, rest);
  if (!result.admitted) throw new Error(`refused: ${result.reason}`);
  return result.runId;
};

type End = { status: "completed" } | { status: "failed"; error: string } | { status: "stopped"; stoppedBy: "owner" | "user_message" | "limit" };
const end = (t: T, runId: Id<"botRuns">, how: End = { status: "completed" }) =>
  t.mutation(api.botRuns.endRun, { internalKey: INTERNAL_KEY, runId, end: how });
const fail = (t: T, runId: Id<"botRuns">) => end(t, runId, { status: "failed", error: "boom" });

const getRun = (t: T, runId: Id<"botRuns">) => t.run((ctx) => ctx.db.get("botRuns", runId)) as Promise<Doc<"botRuns">>;
const getBot = (t: T, botId: Id<"bots">) => t.run((ctx) => ctx.db.get("bots", botId)) as Promise<Doc<"bots">>;
const allRuns = (t: T) => t.run((ctx) => ctx.db.query("botRuns").collect());

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.stubEnv("BOTS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("bots", () => {
  test("the owner creates, reads, changes and deletes a bot", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t, ALICE, { name: "  Tidy  ", toolNames: ["readFiles", "readFiles"] });
    expect(await alice.query(api.bots.get, { botId })).toMatchObject({
      name: "Tidy", toolNames: ["readFiles"], ownerId: ALICE, projectId, consecutiveFailures: 0,
    });

    await alice.mutation(api.bots.update, { botId, name: "Sweeper", mark: "broom", enabled: false });
    expect(await alice.query(api.bots.list, { projectId })).toMatchObject([
      { _id: botId, name: "Sweeper", mark: "broom", enabled: false, instructions: FIELDS.instructions },
    ]);

    await alice.mutation(api.bots.remove, { botId });
    expect(await alice.query(api.bots.list, { projectId })).toEqual([]);
    await expect(alice.query(api.bots.get, { botId })).rejects.toMatchObject(code("NOT_FOUND"));
  });

  test("another user is refused on every function, and so is a signed-out one", async () => {
    const { t, bob } = setup();
    const { projectId, botId } = await addBot(t);
    const runId = await start(t, botId);

    const calls = (as: Pick<T, "query" | "mutation">) => [
      () => as.query(api.bots.list, { projectId }),
      () => as.query(api.bots.get, { botId }),
      () => as.mutation(api.bots.create, { projectId, ...FIELDS }),
      () => as.mutation(api.bots.update, { botId, name: "Mine" }),
      () => as.mutation(api.bots.remove, { botId }),
      () => as.mutation(api.botRuns.stopRun, { runId }),
      () => as.mutation(api.botRuns.stopChain, { runId }),
    ];
    for (const call of calls(bob)) {
      await expect(call()).rejects.toMatchObject({ data: { code: expect.stringMatching(/^(FORBIDDEN|NOT_FOUND)$/) } });
    }
    for (const call of [...calls(t), () => t.mutation(api.botRuns.stopAll, {})]) {
      await expect(call()).rejects.toMatchObject(code("UNAUTHENTICATED"));
    }
    await expect(admit(t, botId, { ownerId: BOB })).rejects.toMatchObject(code("NOT_FOUND"));
    // Bob can't hang his bot's run off Alice's either.
    const his = await addBot(t, BOB);
    await expect(admit(t, his.botId, { ownerId: BOB, parentRunId: runId })).rejects.toMatchObject(code("NOT_FOUND"));

    expect(await getBot(t, botId)).toMatchObject({ name: "Tidy" });
    expect(await getRun(t, runId)).toMatchObject({ status: "running" });
  });

  test("the server functions need the internal key", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const runId = await start(t, botId);
    const internalKey = "wrong";
    await expect(
      t.mutation(api.botRuns.admitBotRun, { internalKey, botId, ownerId: ALICE, dedupeKey: "k" }),
    ).rejects.toMatchObject(code("UNAUTHENTICATED"));
    await expect(
      t.mutation(api.botRuns.endRun, { internalKey, runId, end: { status: "completed" } }),
    ).rejects.toMatchObject(code("UNAUTHENTICATED"));
  });

  test("create and update refuse invalid fields", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    for (const change of [{ name: "   " }, { toolNames: ["delegateTasks"] }, { creditsPerRun: 0 }, { model: { modelId: "" } }]) {
      await expect(alice.mutation(api.bots.create, { projectId, ...FIELDS, ...change })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
      await expect(alice.mutation(api.bots.update, { botId, ...change })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
    // Checked against the stored run cap of 5.
    await expect(alice.mutation(api.bots.update, { botId, creditsPerDay: 4 })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
  });

  test("a bot's key, skills and connections must be the owner's and in that project", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const otherProject = await addProject(t);
    const seeded = await t.run(async (ctx) => {
      const sealed = {
        kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i", authTag: "a", maskedPreview: "…",
      };
      const key = (userId: string) => ctx.db.insert("aiProviderKeys", {
        userId, provider: "custom", label: "Key", modelIds: ["my-model"], secretRef: `ref-${userId}`,
        ...sealed, status: "active", createdAt: 1, updatedAt: 1,
      });
      const skill = (ownerId: string, project?: Id<"projects">) => ctx.db.insert("skills", {
        ownerId, projectId: project, name: "s", description: "d", body: "b", source: "user", updatedAt: 1,
      });
      const link = async (project: Id<"projects">) => ctx.db.insert("projectConnections", {
        projectId: project, ownerId: ALICE, enabled: true, readOnly: true, providerScope: {}, writeApproved: false,
        createdAt: 1, updatedAt: 1,
        userConnectionId: await ctx.db.insert("userConnections", {
          userId: ALICE, providerId: "p", label: "L", authMode: "none", serverUrl: "https://example.com", status: "active",
          credentialRef: "r", ...sealed, scopes: [], createdAt: 1, updatedAt: 1,
        }),
      });
      return {
        myKey: await key(ALICE), bobsKey: await key(BOB),
        mySkill: await skill(ALICE, projectId), librarySkill: await skill(ALICE),
        otherSkill: await skill(ALICE, otherProject), bobsSkill: await skill(BOB),
        myLink: await link(projectId), otherLink: await link(otherProject),
      };
    });
    const update = (change: Partial<typeof FIELDS> & { model?: Doc<"bots">["model"] }) =>
      alice.mutation(api.bots.update, { botId, ...change });

    const skillKeys = [`user:${seeded.mySkill}`, `user:${seeded.librarySkill}`];
    await update({ model: { keyId: seeded.myKey, modelId: "my-model" }, skillKeys, connectionIds: [seeded.myLink] });
    expect(await getBot(t, botId)).toMatchObject({ skillKeys, connectionIds: [seeded.myLink] });

    await expect(update({ model: { keyId: seeded.bobsKey, modelId: "my-model" } })).rejects.toMatchObject(code("NOT_FOUND"));
    await expect(update({ model: { keyId: seeded.myKey, modelId: "other-model" } })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    for (const id of [seeded.otherSkill, seeded.bobsSkill]) {
      await expect(update({ skillKeys: [`user:${id}`] })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
    await expect(update({ connectionIds: [seeded.otherLink] })).rejects.toMatchObject(code("INVALID_ARGUMENT"));

    // A pick removed since doesn't block other edits.
    await t.run((ctx) => ctx.db.delete("projectConnections", seeded.myLink));
    await update({ name: "Renamed" });
    expect(await getBot(t, botId)).toMatchObject({ name: "Renamed", connectionIds: [seeded.myLink] });
  });

  test("a project holds MAX_BOTS_PER_PROJECT bots", async () => {
    const { t, alice } = setup();
    const { projectId } = await addBot(t);
    for (let i = 1; i < MAX_BOTS_PER_PROJECT; i++) await alice.mutation(api.bots.create, { projectId, ...FIELDS });
    await expect(alice.mutation(api.bots.create, { projectId, ...FIELDS })).rejects.toMatchObject(code("LIMIT_EXCEEDED"));
    expect(await alice.query(api.bots.list, { projectId })).toHaveLength(MAX_BOTS_PER_PROJECT);
  });
});

describe("admitBotRun", () => {
  test("records an admitted run", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    expect(await getRun(t, await start(t, botId))).toMatchObject({
      botId, botName: "Tidy", projectId, ownerId: ALICE, depth: 0, status: "running", reservedCredits: 5,
    });
  });

  test("refuses unless BOTS_ENABLED is exactly true", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    for (const value of [undefined, "", "1", "TRUE", "false"]) {
      vi.stubEnv("BOTS_ENABLED", value);
      expect(await admit(t, botId)).toMatchObject({ admitted: false, reason: "bots_off", message: expect.any(String) });
    }
    expect(await allRuns(t)).toEqual([]);
  });

  test("refuses a switched-off bot, and one whose project is being deleted", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t, ALICE, { enabled: false });
    expect(await admit(t, botId)).toMatchObject({ reason: "bot_disabled" });
    await alice.mutation(api.bots.update, { botId, enabled: true });
    await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1 }));
    await expect(admit(t, botId)).rejects.toMatchObject(code("NOT_FOUND"));
  });

  test("a repeated key returns the first run, whatever has changed since", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t);
    const runId = await start(t, botId, { dedupeKey: "delivery-1" });
    const again = { admitted: true, runId, existing: true };
    expect(await admit(t, botId, { dedupeKey: "delivery-1" })).toEqual(again);
    await end(t, runId);
    await alice.mutation(api.bots.update, { botId, enabled: false });
    vi.stubEnv("BOTS_ENABLED", "false");
    expect(await admit(t, botId, { dedupeKey: "delivery-1" })).toEqual(again);
    expect(await allRuns(t)).toHaveLength(1);
  });

  test("a key belongs to one bot and has a bounded length", async () => {
    const { t } = setup();
    const [first, second] = [await addBot(t), await addBot(t)];
    const dedupeKey = "x".repeat(DEDUPE_KEY_MAX_LENGTH);
    expect(await start(t, first.botId, { dedupeKey })).not.toBe(await start(t, second.botId, { dedupeKey }));
    for (const bad of ["", `${dedupeKey}x`]) {
      await expect(admit(t, first.botId, { dedupeKey: bad })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
  });

  test("simultaneous starts: one per key, one per project, two per owner", async () => {
    const { t } = setup();
    const bots = [await addBot(t), await addBot(t), await addBot(t)];

    const sameKey = await Promise.all([1, 2, 3].map(() => admit(t, bots[0].botId, { dedupeKey: "same" })));
    expect(sameKey.filter((r) => r.admitted && !r.existing)).toHaveLength(1);
    expect(await allRuns(t)).toHaveLength(1);
    await end(t, (await allRuns(t))[0]._id);

    const sameProject = await Promise.all([admit(t, bots[0].botId), admit(t, bots[0].botId)]);
    expect(sameProject.map((r) => (r.admitted ? "ok" : r.reason)).sort()).toEqual(["ok", "project_busy"]);
    for (const run of await allRuns(t)) await end(t, run._id);

    const sameOwner = await Promise.all(bots.map(({ botId }) => admit(t, botId)));
    expect(sameOwner.filter((r) => r.admitted)).toHaveLength(MAX_PARALLEL_RUNS_PER_OWNER);
    expect(sameOwner.filter((r) => !r.admitted)).toMatchObject([{ reason: "owner_busy" }]);
  });

  test("an owner's parallel limit frees up when a run ends and ignores other owners", async () => {
    const { t } = setup();
    const his = await addBot(t, BOB);
    await start(t, his.botId, { ownerId: BOB });
    const runs: Id<"botRuns">[] = [];
    for (let i = 0; i < MAX_PARALLEL_RUNS_PER_OWNER; i++) runs.push(await start(t, (await addBot(t)).botId));
    const { botId } = await addBot(t);
    expect(await admit(t, botId)).toMatchObject({ reason: "owner_busy" });
    await end(t, runs[0]);
    await start(t, botId);
  });

  test("a project with a running message is busy; a finished one is not", async () => {
    const { t } = setup();
    const { projectId, botId } = await addBot(t);
    const messageId = await t.run(async (ctx) =>
      ctx.db.insert("messages", {
        projectId, role: "assistant", content: "", status: "processing",
        conversationId: await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 }),
      }),
    );
    expect(await admit(t, botId)).toMatchObject({ reason: "project_busy" });
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
    await start(t, botId);
  });

  test("a bot runs MAX_RUNS_PER_BOT_PER_DAY times per UTC day", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    for (let i = 0; i < MAX_RUNS_PER_BOT_PER_DAY; i++) await end(t, await start(t, botId));
    vi.setSystemTime(NOON + DAY_MS / 2 - 1);
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_runs" });
    vi.setSystemTime(NOON + DAY_MS / 2);
    await start(t, botId);
  });

  test("the day's reserved credits may reach the daily cap but not pass it", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t, ALICE, { creditsPerRun: 5, creditsPerDay: 10 });
    await end(t, await start(t, botId));
    await alice.mutation(api.bots.update, { botId, creditsPerRun: 6 });
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_credits" });
    await alice.mutation(api.bots.update, { botId, creditsPerRun: 5 });
    await end(t, await start(t, botId));
    expect(await admit(t, botId)).toMatchObject({ reason: "daily_credits" });
  });

  test("a chain goes two hand-offs deep", async () => {
    const { t } = setup();
    const { botId } = await addBot(t);
    const runs = [await start(t, botId)];
    for (const depth of [1, 2]) {
      await end(t, runs[depth - 1]);
      runs.push(await start(t, botId, { parentRunId: runs[depth - 1] }));
      expect(await getRun(t, runs[depth])).toMatchObject({ depth, parentRunId: runs[depth - 1], rootRunId: runs[0] });
    }
    await end(t, runs[2]);
    expect(await admit(t, botId, { parentRunId: runs[2] })).toMatchObject({ reason: "depth_limit" });
  });

  test("a chain has at most MAX_RUNS_PER_CHAIN runs, and none after one was stopped", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t);
    const root = await start(t, botId);
    await end(t, root);
    for (let i = 1; i < MAX_RUNS_PER_CHAIN; i++) await end(t, await start(t, botId, { parentRunId: root }));
    expect(await admit(t, botId, { parentRunId: root })).toMatchObject({ reason: "chain_limit" });

    const other = await start(t, botId);
    await alice.mutation(api.botRuns.stopRun, { runId: other });
    expect(await admit(t, botId, { parentRunId: other })).toMatchObject({ reason: "chain_stopped" });
  });
});

describe("ending a run", () => {
  test.each<End>([
    { status: "completed" },
    { status: "failed", error: "boom" },
    { status: "stopped", stoppedBy: "user_message" },
    { status: "stopped", stoppedBy: "limit" },
  ])("$status is final", async (first) => {
    const { t, alice } = setup();
    const { botId } = await addBot(t);
    const runId = await start(t, botId);
    expect(await end(t, runId, first)).toBe(true);
    const ended = await getRun(t, runId);
    expect(ended).toMatchObject({ ...first, endedAt: NOON });

    vi.setSystemTime(NOON + 1);
    expect(await end(t, runId)).toBe(false);
    expect(await fail(t, runId)).toBe(false);
    for (const stop of [api.botRuns.stopRun, api.botRuns.stopChain]) expect(await alice.mutation(stop, { runId })).toEqual([]);
    expect(await alice.mutation(api.botRuns.stopAll, {})).toEqual([]);
    expect(await getRun(t, runId)).toEqual(ended);
  });

  test("a long error is cut", async () => {
    const { t } = setup();
    const runId = await start(t, (await addBot(t)).botId);
    await end(t, runId, { status: "failed", error: "x".repeat(RUN_ERROR_MAX_LENGTH + 1) });
    expect((await getRun(t, runId)).error).toHaveLength(RUN_ERROR_MAX_LENGTH);
  });

  test("three failures in a row switch the bot off; switching it on starts the count again", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t);
    for (let i = 1; i < FAILURES_TO_DISABLE; i++) await fail(t, await start(t, botId));
    // Reporting a failure twice counts once, a stop counts neither way, and a success resets.
    const stopped = await start(t, botId);
    await alice.mutation(api.botRuns.stopRun, { runId: stopped });
    await fail(t, stopped);
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: FAILURES_TO_DISABLE - 1 });
    await end(t, await start(t, botId));
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: 0 });

    for (let i = 0; i < FAILURES_TO_DISABLE; i++) await fail(t, await start(t, botId));
    expect(await getBot(t, botId)).toMatchObject({ enabled: false, consecutiveFailures: FAILURES_TO_DISABLE });
    expect(await admit(t, botId)).toMatchObject({ reason: "bot_disabled" });

    await alice.mutation(api.bots.update, { botId, enabled: true });
    expect(await getBot(t, botId)).toMatchObject({ enabled: true, consecutiveFailures: 0 });
    await start(t, botId);
  });
});

describe("stopping", () => {
  test("stopRun stops the named run and never a newer one", async () => {
    const { t, alice } = setup();
    const { botId } = await addBot(t);
    const old = await start(t, botId);
    await end(t, old);
    const current = await start(t, botId);
    expect(await alice.mutation(api.botRuns.stopRun, { runId: old })).toEqual([]);
    expect(await getRun(t, current)).toMatchObject({ status: "running" });
    expect(await alice.mutation(api.botRuns.stopRun, { runId: current })).toEqual([current]);
    expect(await getRun(t, current)).toMatchObject({ status: "stopped", stoppedBy: "owner" });
  });

  test("stopChain reaches the chain from any of its runs and leaves other chains alone", async () => {
    const { t, alice } = setup();
    const [first, second] = [await addBot(t), await addBot(t)];
    const root = await start(t, first.botId);
    await end(t, root);
    const child = await start(t, second.botId, { parentRunId: root });
    const unrelated = await start(t, first.botId);
    expect(await alice.mutation(api.botRuns.stopChain, { runId: root })).toEqual([child]);
    expect(await getRun(t, root)).toMatchObject({ status: "completed" });
    expect(await getRun(t, unrelated)).toMatchObject({ status: "running" });
  });

  test("stopAll stops every run of the caller's and nobody else's", async () => {
    const { t, alice } = setup();
    const mine = [await start(t, (await addBot(t)).botId), await start(t, (await addBot(t)).botId)];
    const his = await start(t, (await addBot(t, BOB)).botId, { ownerId: BOB });
    expect((await alice.mutation(api.botRuns.stopAll, {})).sort()).toEqual([...mine].sort());
    for (const runId of mine) expect(await getRun(t, runId)).toMatchObject({ status: "stopped" });
    expect(await getRun(t, his)).toMatchObject({ status: "running" });
  });
});

describe("deletion", () => {
  test("deleting a bot stops its run, keeps the row and leaves the project's other bots", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const other = await alice.mutation(api.bots.create, { projectId, ...FIELDS });
    const runId = await start(t, botId);
    await alice.mutation(api.bots.remove, { botId: other });
    expect(await getRun(t, runId)).toMatchObject({ status: "running" });
    await alice.mutation(api.bots.remove, { botId });
    expect(await getRun(t, runId)).toMatchObject({ status: "stopped", stoppedBy: "owner", botName: "Tidy" });
    // The run reports back after its bot is gone.
    expect(await fail(t, runId)).toBe(false);
  });

  test("deleting a project stops its run at once, then removes its bots and runs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const kept = await addBot(t);
    const runId = await start(t, botId);
    const keptRun = await start(t, kept.botId);

    await alice.mutation(api.projects.remove, { id: projectId });
    expect(await getRun(t, runId)).toMatchObject({ status: "stopped" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await getBot(t, botId)).toBeNull();
    expect(await allRuns(t)).toMatchObject([{ _id: keptRun, status: "running" }]);
    expect(await getBot(t, kept.botId)).not.toBeNull();
    expect(await end(t, runId)).toBe(false);
  });

  test("deleting an account stops its runs at once, then removes its bots and runs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOON);
    const { t } = setup();
    const { botId } = await addBot(t);
    const his = await addBot(t, BOB);
    const runId = await start(t, botId);
    const hisRun = await start(t, his.botId, { ownerId: BOB });

    await t.mutation(internal.users.markDeleted, { clerkUserId: ALICE });
    expect(await getRun(t, runId)).toMatchObject({ status: "stopped" });
    await expect(admit(t, botId)).rejects.toMatchObject(code("NOT_FOUND"));
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await getBot(t, botId)).toBeNull();
    expect(await allRuns(t)).toMatchObject([{ _id: hisRun, status: "running" }]);
  });
});
