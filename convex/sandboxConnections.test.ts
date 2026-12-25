// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createCheckpoint } from "./checkpoints";
import { MAX_SANDBOX_CONNECTIONS } from "./sandboxConnections";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const ALICE = "user_alice";
const BOB = "user_bob";
const internalKey = "test-internal-key";

const KEY = {
  secretRef: "SEALED-ref",
  kekProvider: "SEALED-provider",
  kekKeyId: "SEALED-kek",
  wrappedDek: "SEALED-dek",
  ciphertext: "SEALED-ct",
  iv: "SEALED-iv",
  authTag: "SEALED-tag",
  fingerprint: "SEALED-print",
  maskedPreview: "••••1234",
};

type Connection = Id<"sandboxConnections">;

function setup() {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: ALICE });
  const bob = t.withIdentity({ subject: BOB });
  return {
    t,
    alice,
    bob,
    connect: (userId = ALICE, label = "Mine") =>
      t.mutation(api.sandboxConnections.create, { internalKey, userId, provider: "e2b", label, ...KEY }),
    project: (ownerId = ALICE, sandboxChoice?: "platform" | Connection) =>
      t.run((ctx) => ctx.db.insert("projects", { name: "p", ownerId, updatedAt: 0, sandboxChoice })),
    row: (id: Connection) => t.run((ctx) => ctx.db.get("sandboxConnections", id)),
    choiceOf: (id: Id<"projects">) => t.run(async (ctx) => (await ctx.db.get("projects", id))!.sandboxChoice ?? "unset"),
    resolve: (projectId?: Id<"projects">, userId = ALICE) =>
      t.query(api.sandboxConnections.resolve, { internalKey, userId, projectId }),
    remove: async (connectionId: Connection) => {
      await t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId: ALICE, connectionId });
    },
  };
}

const ATTEMPT = { attemptId: "attempt-1", name: "codenaya-node22-r1-x", recipeVersion: 1 };
const TESTING = { attemptId: "attempt-1", secretRef: KEY.secretRef, change: { to: "testing" as const } };

const code = (value: string) => ({ data: { code: value } });

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("who may call", () => {
  test("another user is refused by every function and changes nothing", async () => {
    const { t, bob, connect, project, resolve, row } = setup();
    const connectionId = await connect();
    await t.mutation(api.sandboxConnections.beginTemplateBuild, { internalKey, userId: ALICE, connectionId, ...ATTEMPT });
    const projectId = await project();
    const bobsProject = await project(BOB);
    const before = await row(connectionId);
    const asBob = { internalKey, userId: BOB, connectionId };

    expect(await bob.query(api.sandboxConnections.list, {})).toEqual([]);
    expect(await t.query(api.sandboxConnections.getSealed, asBob)).toBeNull();
    const refused = [
      () => bob.mutation(api.sandboxConnections.setDefault, { connectionId }),
      () => bob.mutation(api.sandboxConnections.setProjectChoice, { projectId: bobsProject, choice: connectionId }),
      () => t.mutation(api.sandboxConnections.update, { ...asBob, label: "x", key: { ...KEY, replaces: KEY.secretRef } }),
      () => t.mutation(api.sandboxConnections.markTested, { ...asBob, secretRef: KEY.secretRef, status: "invalid" }),
      () => t.mutation(api.sandboxConnections.markUsed, asBob),
      () => t.mutation(api.sandboxConnections.clearTemplate, { ...asBob, buildId: "b1" }),
      () => t.mutation(api.sandboxConnections.beginRemoval, asBob),
      () => t.mutation(api.sandboxConnections.finishRemoval, asBob),
      () => t.mutation(api.sandboxConnections.beginTemplateBuild, { ...asBob, ...ATTEMPT }),
    ];
    for (const call of refused) await expect(call()).rejects.toMatchObject(code("NOT_FOUND"));
    expect(await t.mutation(api.sandboxConnections.updateTemplateBuild, { ...asBob, ...TESTING })).toBe(false);
    await expect(
      bob.mutation(api.sandboxConnections.setProjectChoice, { projectId, choice: "platform" }),
    ).rejects.toMatchObject(code("FORBIDDEN"));
    await expect(resolve(projectId, BOB)).rejects.toMatchObject(code("FORBIDDEN"));

    expect(await row(connectionId)).toEqual(before);
  });

  test("browser functions need a signed-in user", async () => {
    const { t, connect, project } = setup();
    const connectionId = await connect();
    const projectId = await project();
    for (const call of [
      () => t.query(api.sandboxConnections.list, {}),
      () => t.mutation(api.sandboxConnections.setDefault, { connectionId }),
      () => t.mutation(api.sandboxConnections.setProjectChoice, { projectId }),
    ]) {
      await expect(call()).rejects.toMatchObject(code("UNAUTHENTICATED"));
    }
  });

  test("server functions need the internal key, even from the owner's browser", async () => {
    const { alice, connect } = setup();
    const args = { internalKey: "wrong", userId: ALICE, connectionId: await connect() };
    const { internalKey: wrong, userId } = args;
    for (const call of [
      () => alice.mutation(api.sandboxConnections.create, { internalKey: wrong, userId, provider: "e2b", label: "x", ...KEY }),
      () => alice.mutation(api.sandboxConnections.update, { ...args, label: "x" }),
      () => alice.query(api.sandboxConnections.getSealed, args),
      () => alice.query(api.sandboxConnections.resolve, { internalKey: wrong, userId }),
      () => alice.mutation(api.sandboxConnections.markTested, { ...args, secretRef: KEY.secretRef, status: "active" }),
      () => alice.mutation(api.sandboxConnections.markUsed, args),
      () => alice.mutation(api.sandboxConnections.beginRemoval, args),
      () => alice.mutation(api.sandboxConnections.finishRemoval, args),
      () => alice.query(api.sandboxConnections.listSealed, { internalKey: wrong, userId }),
      () => alice.query(api.sandboxConnections.getForCleanup, { internalKey: wrong, connectionId: args.connectionId }),
      () => alice.mutation(api.sandboxConnections.claimRemovals, { internalKey: wrong }),
      () => alice.mutation(api.sandboxConnections.beginTemplateBuild, { ...args, ...ATTEMPT }),
      () => alice.mutation(api.sandboxConnections.updateTemplateBuild, { ...args, ...TESTING }),
    ]) {
      await expect(call()).rejects.toMatchObject(code("UNAUTHENTICATED"));
    }
  });
});

describe("connections", () => {
  test("the browser gets the allowlisted fields and nothing sealed", async () => {
    const { t, alice, connect } = setup();
    const connectionId = await connect();
    await t.mutation(api.sandboxConnections.markUsed, { internalKey, userId: ALICE, connectionId });
    await t.mutation(api.sandboxConnections.markTested, {
      internalKey, userId: ALICE, connectionId, secretRef: KEY.secretRef, status: "invalid", errorCode: "key_rejected",
    });
    await t.mutation(api.sandboxConnections.update, {
      internalKey, userId: ALICE, connectionId, label: "Renamed",
    });

    const results = [
      await alice.query(api.sandboxConnections.list, {}),
      await alice.mutation(api.sandboxConnections.setDefault, { connectionId }),
    ];
    expect(results[0]).toEqual([{
      _id: connectionId, provider: "e2b", label: "Renamed", maskedPreview: "••••1234", status: "invalid",
      errorCode: "key_rejected", isDefault: false, lastTestedAt: expect.any(Number), lastUsedAt: expect.any(Number),
      isReady: false,
    }]);
    expect(JSON.stringify(results)).not.toContain("SEALED");
  });

  test("provider error text is refused as an error code", async () => {
    const { t, connect } = setup();
    const connectionId = await connect();
    await expect(t.mutation(api.sandboxConnections.markTested, {
      internalKey, userId: ALICE, connectionId, secretRef: KEY.secretRef, status: "invalid", errorCode: "Invalid key e2b_123abc",
    })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    await expect(t.mutation(api.sandboxConnections.updateTemplateBuild, {
      internalKey, userId: ALICE, connectionId, ...TESTING, change: { to: "failed", errorCode: "Build log: e2b_123abc", isBuildOver: true },
    })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
  });

  test("a new key replaces the whole sealed bundle and makes the connection active", async () => {
    const { t, connect, row } = setup();
    const connectionId = await connect();
    const args = { internalKey, userId: ALICE, connectionId };
    await t.mutation(api.sandboxConnections.update, {
      ...args, key: { ...KEY, secretRef: "ref-1", workspace: "old-team", replaces: KEY.secretRef },
    });
    expect((await row(connectionId))?.workspace).toBe("old-team");
    await t.mutation(api.sandboxConnections.markTested, {
      ...args, secretRef: "ref-1", status: "invalid", errorCode: "key_rejected",
    });

    const key = { ...KEY, secretRef: "ref-2", ciphertext: "ct-2", fingerprint: undefined, replaces: "ref-1" };
    await t.mutation(api.sandboxConnections.update, { ...args, key });

    const updated = await t.query(api.sandboxConnections.getSealed, args);
    expect(updated).toMatchObject({ secretRef: "ref-2", ciphertext: "ct-2", label: "Mine", status: "active" });
    expect(updated).toEqual(await row(connectionId));
    expect(updated?.workspace).toBeUndefined();
    expect(updated?.fingerprint).toBeUndefined();
    expect(updated?.errorCode).toBeUndefined();
  });

  test("a new key needs its own secretRef, and to replace the key whose sandboxes were stopped", async () => {
    const { t, connect, row } = setup();
    const connectionId = await connect();
    const before = await row(connectionId);
    const update = (key: { secretRef: string; replaces: string }) =>
      t.mutation(api.sandboxConnections.update, { internalKey, userId: ALICE, connectionId, key: { ...KEY, ...key } });

    await expect(update({ secretRef: KEY.secretRef, replaces: KEY.secretRef })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    await expect(update({ secretRef: "ref-2", replaces: "ref-0" })).rejects.toMatchObject(code("CONFLICT"));
    expect(await row(connectionId)).toEqual(before);

    await update({ secretRef: "ref-2", replaces: KEY.secretRef });
    expect(await row(connectionId)).toMatchObject({ secretRef: "ref-2", keyChangedAt: expect.any(Number) });
    expect(await row(connectionId)).not.toHaveProperty("replaces");
  });

  test("a late test result for a replaced key changes nothing", async () => {
    const { t, connect, row } = setup();
    const connectionId = await connect();
    const args = { internalKey, userId: ALICE, connectionId };
    const tested = (await t.query(api.sandboxConnections.getSealed, args))!.secretRef;
    await t.mutation(api.sandboxConnections.update, { ...args, key: { ...KEY, secretRef: "ref-2", replaces: tested } });

    const active = await row(connectionId);
    await t.mutation(api.sandboxConnections.markTested, {
      ...args, secretRef: tested, status: "invalid", errorCode: "key_rejected",
    });
    expect(await row(connectionId)).toEqual(active);

    await t.mutation(api.sandboxConnections.markTested, {
      ...args, secretRef: "ref-2", status: "invalid", errorCode: "key_rejected",
    });
    const rejected = await row(connectionId);
    expect(rejected).toMatchObject({ status: "invalid", errorCode: "key_rejected" });
    await t.mutation(api.sandboxConnections.markTested, { ...args, secretRef: tested, status: "active" });
    expect(await row(connectionId)).toEqual(rejected);
  });

  test("a malformed id is null or NOT_FOUND, not a validation error", async () => {
    const { t } = setup();
    const args = { internalKey, userId: ALICE, connectionId: "nope" };
    expect(await t.query(api.sandboxConnections.getSealed, args)).toBeNull();
    await expect(t.mutation(api.sandboxConnections.markUsed, args)).rejects.toMatchObject(code("NOT_FOUND"));
  });

  test("at most 5 per user; one being removed frees its place", async () => {
    const { connect, remove } = setup();
    const first = await connect();
    for (let i = 1; i < MAX_SANDBOX_CONNECTIONS; i++) await connect();
    await expect(connect()).rejects.toMatchObject(code("LIMIT_EXCEEDED"));
    await connect(BOB);

    await remove(first);
    await connect();
    await expect(connect()).rejects.toMatchObject(code("LIMIT_EXCEEDED"));
  });

  test("at most 10 with the ones being removed, until a removal finishes", async () => {
    const { t, connect, remove } = setup();
    const removed: Connection[] = [];
    for (let i = 0; i < 6; i++) {
      removed.push(await connect());
      await remove(removed[i]);
    }
    for (let i = 0; i < 4; i++) await connect();
    await expect(connect()).rejects.toMatchObject({ data: { code: "LIMIT_EXCEEDED", reason: "removals_pending" } });
    await connect(BOB);

    await t.mutation(api.sandboxConnections.finishRemoval, { internalKey, userId: ALICE, connectionId: removed[0] });
    await connect();
    // Five live ones are the usual limit, however many are being removed.
    const refused = await connect().catch((error: { data: object }) => error.data);
    expect(refused).toMatchObject({ code: "LIMIT_EXCEEDED" });
    expect(refused).not.toHaveProperty("reason");
  });

  test("switching the default leaves exactly one, and null clears it", async () => {
    const { alice, connect } = setup();
    const first = await connect();
    const second = await connect();
    const defaults = async () =>
      (await alice.query(api.sandboxConnections.list, {})).filter((c) => c.isDefault).map((c) => c._id);

    expect(await defaults()).toEqual([]);
    for (const connectionId of [first, second]) {
      await alice.mutation(api.sandboxConnections.setDefault, { connectionId });
      expect(await defaults()).toEqual([connectionId]);
    }
    await alice.mutation(api.sandboxConnections.setDefault, { connectionId: null });
    expect(await defaults()).toEqual([]);
  });
});

describe("resolve", () => {
  test("project setting, then the owner's default, then ours", async () => {
    const { alice, connect, project, resolve } = setup();
    const pinned = await connect();
    const fallback = await connect();
    const projectId = await project();
    const choose = (choice?: "platform" | Connection) =>
      alice.mutation(api.sandboxConnections.setProjectChoice, { projectId, choice });

    expect(await resolve(projectId)).toEqual({ kind: "platform" });
    expect(await resolve()).toEqual({ kind: "platform" });

    await alice.mutation(api.sandboxConnections.setDefault, { connectionId: fallback });
    const viaDefault = { kind: "connection", connectionId: fallback, provider: "e2b", status: "active" };
    expect(await resolve(projectId)).toEqual(viaDefault);
    expect(await resolve()).toEqual(viaDefault);

    await choose(pinned);
    expect(await resolve(projectId)).toEqual({ ...viaDefault, connectionId: pinned });
    await choose("platform");
    expect(await resolve(projectId)).toEqual({ kind: "platform" });
    await choose();
    expect(await resolve(projectId)).toEqual(viaDefault);
  });

  test("a pinned connection being removed, gone or someone else's is unavailable, whatever the default", async () => {
    const { t, alice, connect, project, resolve, remove } = setup();
    const pinned = await connect();
    const projectId = await project(ALICE, pinned);
    const foreign = await project(ALICE, await connect(BOB));
    await alice.mutation(api.sandboxConnections.setDefault, { connectionId: await connect() });

    expect(await resolve(foreign)).toEqual({ kind: "unavailable" });
    await remove(pinned);
    expect(await resolve(projectId)).toEqual({ kind: "unavailable" });
    await t.mutation(api.sandboxConnections.finishRemoval, { internalKey, userId: ALICE, connectionId: pinned });
    expect(await resolve(projectId)).toEqual({ kind: "unavailable" });
  });

  test("a rejected key still resolves to its connection, pinned or default, never to ours", async () => {
    const { t, alice, connect, project, resolve } = setup();
    const connectionId = await connect();
    await t.mutation(api.sandboxConnections.markTested, {
      internalKey, userId: ALICE, connectionId, secretRef: KEY.secretRef, status: "invalid",
    });
    const rejected = { kind: "connection", connectionId, provider: "e2b", status: "invalid" };
    expect(await resolve(await project(ALICE, connectionId))).toEqual(rejected);

    await alice.mutation(api.sandboxConnections.setDefault, { connectionId });
    expect(await resolve(await project())).toEqual(rejected);
    expect(await resolve()).toEqual(rejected);
  });
});

describe("removal", () => {
  test("marks first, keeps the first time, and deletes only once marked", async () => {
    vi.useFakeTimers({ now: 1_000 });
    const { t, alice, connect, project, resolve, row } = setup();
    const connectionId = await connect();
    const projectId = await project();
    const args = { internalKey, userId: ALICE, connectionId };
    await alice.mutation(api.sandboxConnections.setDefault, { connectionId });
    await expect(t.mutation(api.sandboxConnections.finishRemoval, args)).rejects.toMatchObject(code("CONFLICT"));

    const other = { ...args, connectionId: await connect() };
    expect(await t.mutation(api.sandboxConnections.beginRemoval, other)).toEqual({ wasDefault: false });
    expect(await t.mutation(api.sandboxConnections.beginRemoval, args)).toEqual({ wasDefault: true });
    vi.setSystemTime(9_000);
    expect(await t.mutation(api.sandboxConnections.beginRemoval, args)).toEqual({ wasDefault: false });
    expect(await row(connectionId)).toMatchObject({ removingAt: 1_000, isDefault: false, ciphertext: KEY.ciphertext });

    // Out of use at once.
    expect(await alice.query(api.sandboxConnections.list, {})).toEqual([]);
    expect(await t.query(api.sandboxConnections.getSealed, args)).toBeNull();
    expect(await resolve(projectId)).toEqual({ kind: "platform" });
    for (const call of [
      () => alice.mutation(api.sandboxConnections.setDefault, { connectionId }),
      () => alice.mutation(api.sandboxConnections.setProjectChoice, { projectId, choice: connectionId }),
      () => t.mutation(api.sandboxConnections.update, { ...args, key: { ...KEY, secretRef: "ref-2", replaces: KEY.secretRef } }),
      () => t.mutation(api.sandboxConnections.markTested, { ...args, secretRef: KEY.secretRef, status: "active" }),
      () => t.mutation(api.sandboxConnections.markUsed, args),
      () => t.mutation(api.sandboxConnections.beginTemplateBuild, { ...args, ...ATTEMPT }),
    ]) {
      await expect(call()).rejects.toMatchObject(code("NOT_FOUND"));
    }

    await t.mutation(api.sandboxConnections.finishRemoval, args);
    expect(await row(connectionId)).toBeNull();
  });

  test("removals take turns, so a batch that can't be finished doesn't hold up the next", async () => {
    vi.useFakeTimers({ now: 1_000 });
    const { t, connect } = setup();
    const ids: Connection[] = [];
    for (let i = 0; i < 12; i++) {
      const connectionId = await connect(`user_${i}`);
      await t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId: `user_${i}`, connectionId });
      ids.push(connectionId);
    }
    await connect();
    const claim = async () => {
      vi.advanceTimersByTime(1_000);
      return (await t.mutation(api.sandboxConnections.claimRemovals, { internalKey })).map(({ _id }) => _id);
    };
    expect(await claim()).toEqual(ids.slice(0, 10));
    expect(await claim()).toEqual([...ids.slice(10), ...ids.slice(0, 8)]);
  });

  test("a flood of new removals doesn't go ahead of one already tried, nor of one stored with 0", async () => {
    vi.useFakeTimers({ now: 1_000 });
    const { t, connect } = setup();
    const removeFor = async (userId: string) => {
      const connectionId = await connect(userId);
      await t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId, connectionId });
      vi.advanceTimersByTime(1_000);
      return connectionId;
    };
    const claim = async () => (await t.mutation(api.sandboxConnections.claimRemovals, { internalKey })).map(({ _id }) => _id);

    const bobs = await removeFor(BOB);
    expect(await claim()).toEqual([bobs]);
    vi.advanceTimersByTime(1_000);
    const flood: Connection[] = [];
    for (let i = 0; i < 12; i++) flood.push(await removeFor(`user_${i}`));
    const old = await removeFor("user_old");
    await t.run((ctx) => ctx.db.patch("sandboxConnections", old, { sweptAt: 0 }));
    expect(await claim()).toEqual([old, bobs, ...flood.slice(0, 8)]);
  });

  test("account deletion marks the user's connections and the purge keeps the rows", async () => {
    vi.useFakeTimers();
    const { t, alice, connect, project, row } = setup();
    const early = await connect();
    const live = await connect();
    const bobs = await connect(BOB);
    await alice.mutation(api.sandboxConnections.setDefault, { connectionId: live });
    await project(ALICE, live);
    await t.run((ctx) => ctx.db.patch("sandboxConnections", early, { removingAt: 1 }));

    await t.mutation(internal.users.markDeleted, { clerkUserId: ALICE });
    expect(await row(live)).toMatchObject({ removingAt: Date.now(), sweptAt: Date.now(), isDefault: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run((ctx) => ctx.db.query("projects").collect())).toEqual([]);
    expect((await row(live))?.removingAt).toBeTypeOf("number");
    expect((await row(early))?.removingAt).toBe(1);
    expect((await row(bobs))?.removingAt).toBeUndefined();
    // A connection test that was still running can't add a row nobody would remove.
    await expect(connect()).rejects.toMatchObject(code("NOT_FOUND"));
  });
});

describe("template builds", () => {
  const begin = { internalKey, userId: ALICE, ...ATTEMPT };

  test("an attempt that ended can't be written to, so a late job makes nothing ready", async () => {
    const { t, connect, row } = setup();
    const connectionId = await connect();
    const write = (change: FunctionArgs<typeof api.sandboxConnections.updateTemplateBuild>["change"]) =>
      t.mutation(api.sandboxConnections.updateTemplateBuild, { internalKey, userId: ALICE, connectionId, ...TESTING, change });
    await t.mutation(api.sandboxConnections.beginTemplateBuild, { ...begin, connectionId });
    expect(await write({ to: "created", templateId: "t1", buildId: "b1" })).toBe(true);
    await t.mutation(internal.sandboxConnections.expireTemplateBuild, { connectionId, attemptId: ATTEMPT.attemptId });
    expect(await write({ to: "ready" })).toBe(false);
    expect(await row(connectionId)).toMatchObject({ templateBuild: { state: "failed", errorCode: "timed_out" } });
    expect((await row(connectionId))?.template).toBeUndefined();
  });

  test("a new recipe doesn't take over an earlier recipe's build", async () => {
    const { t, connect, row } = setup();
    const connectionId = await connect();
    await t.run((ctx) => ctx.db.patch("sandboxConnections", connectionId, {
      templateBuild: { attemptId: "old", name: "old", recipeVersion: 0, templateId: "t0", buildId: "b0", state: "failed", step: "building", expiresAt: 0 },
    }));
    await t.mutation(api.sandboxConnections.beginTemplateBuild, { ...begin, connectionId });
    const build = (await row(connectionId))?.templateBuild;
    expect(build).toMatchObject({ name: ATTEMPT.name, recipeVersion: 1 });
    expect(build?.buildId).toBeUndefined();
  });
});

describe("a template that is gone", () => {
  const template = { name: "codenaya-node22-r1-old", templateId: "t1", buildId: "b1", recipeVersion: 1 };
  const clear = { internalKey, userId: ALICE, buildId: "b1" };

  test("is dropped, so that a build can be asked for again, which first looks for it", async () => {
    const { t, connect, row } = setup();
    const connectionId = await connect();
    await t.run((ctx) => ctx.db.patch("sandboxConnections", connectionId, { template }));
    await t.mutation(api.sandboxConnections.clearTemplate, { ...clear, connectionId });
    expect((await row(connectionId))?.template).toBeUndefined();
    expect((await row(connectionId))?.templateBuild).toMatchObject({ ...template, state: "failed", errorCode: "template_missing" });

    const begin = { internalKey, userId: ALICE, connectionId, ...ATTEMPT };
    expect(await t.mutation(api.sandboxConnections.beginTemplateBuild, begin)).toBe("started");
    expect((await row(connectionId))?.templateBuild).toMatchObject({ name: template.name, buildId: "b1", state: "building" });
  });

  test("leaves a newer build alone", async () => {
    const { t, connect, row } = setup();
    const connectionId = await connect();
    const newer = { ...template, buildId: "b2" };
    await t.run((ctx) => ctx.db.patch("sandboxConnections", connectionId, { template: newer }));
    await t.mutation(api.sandboxConnections.clearTemplate, { ...clear, connectionId });
    expect((await row(connectionId))?.template).toEqual(newer);

    // Nor does it end one that is under way.
    const building = { ...template, attemptId: "a", state: "building" as const, step: "building" as const, expiresAt: 1 };
    await t.run((ctx) => ctx.db.patch("sandboxConnections", connectionId, { template, templateBuild: building }));
    await t.mutation(api.sandboxConnections.clearTemplate, { ...clear, connectionId });
    expect(await row(connectionId)).toMatchObject({ templateBuild: building });
    expect((await row(connectionId))?.template).toBeUndefined();
  });
});

describe("copies", () => {
  test("the owner's duplicate and fork keep the choice", async () => {
    const { t, alice, connect, project, choiceOf } = setup();
    const connectionId = await connect();
    const projectId = await project(ALICE, connectionId);
    const checkpointId = await t.run((ctx) => createCheckpoint(ctx, { projectId, label: "v1" }));

    const copy = await alice.mutation(api.projects.duplicate, { id: projectId });
    const fork = await alice.mutation(api.projects.forkFromCheckpoint, { checkpointId });
    expect([await choiceOf(copy), await choiceOf(fork)]).toEqual([connectionId, connectionId]);
  });

  test.each(["latest", "snapshot"] as const)("another user's remix of a %s share does not", async (mode) => {
    const { alice, bob, connect, project, choiceOf } = setup();
    const projectId = await project(ALICE, await connect());
    const token = await alice.action(api.projects.createShareLink, { projectId, options: { mode, minutes: 0 } });
    expect(await choiceOf(await bob.mutation(api.projects.remixShared, { token }))).toBe("unset");
  });
});
