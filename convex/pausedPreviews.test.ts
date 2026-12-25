// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PAUSED_PREVIEW_TTL_MS } from "./pausedPreviews";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const setup = async () => {
  const t = convexTest(schema, modules);
  const newProject = (ownerId = ALICE) =>
    t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 0 }));
  const start = (projectId: Id<"projects">, sandboxId: string, bootId = "boot_1", ownerId = ALICE) =>
    t.mutation(api.pausedPreviews.startPause, { internalKey, ownerId, projectId, sandboxId, bootId, createdBootId: "boot_1" });
  const finish = (sandboxId: string) => t.mutation(api.pausedPreviews.finishPause, { internalKey, sandboxId });
  const pause = async (projectId: Id<"projects">, sandboxId: string, bootId?: string) => {
    vi.advanceTimersByTime(1);
    expect(await start(projectId, sandboxId, bootId)).toBe(true);
    expect(await finish(sandboxId)).toBe(true);
  };
  const paused = (projectId: Id<"projects">, ownerId = ALICE) =>
    t.query(api.pausedPreviews.getPaused, { internalKey, ownerId, projectId });
  const claim = (projectId: Id<"projects">, sandboxId: string, bootId = "boot_2", ownerId = ALICE) =>
    t.mutation(api.pausedPreviews.claim, { internalKey, ownerId, projectId, sandboxId, bootId });
  const due = (all = false) => t.query(api.pausedPreviews.listDue, { internalKey, all });
  const recordKill = (sandboxId: string, killed: boolean) =>
    t.mutation(api.pausedPreviews.recordKill, { internalKey, sandboxId, killed });
  return { t, newProject, start, finish, pause, paused, claim, due, recordKill, projectId: await newProject() };
};

describe("paused previews (#361)", () => {
  test("need the internal key", async () => {
    const { t, projectId } = await setup();
    await expect(t.query(api.pausedPreviews.getPaused, { internalKey: "wrong", ownerId: ALICE, projectId })).rejects.toThrow();
    await expect(t.query(api.pausedPreviews.listDue, { internalKey: "wrong", all: true })).rejects.toThrow();
  });

  test("only the project's owner can pause, find, claim or discard one", async () => {
    const { t, projectId, pause, start, paused, claim } = await setup();
    await expect(start(projectId, "e2b:b", "boot_1", BOB)).rejects.toThrow();
    await pause(projectId, "e2b:a");
    await expect(paused(projectId, BOB)).rejects.toThrow();
    await expect(claim(projectId, "e2b:a", "boot_2", BOB)).rejects.toThrow();
    await expect(t.mutation(api.pausedPreviews.discard, { internalKey, ownerId: BOB, projectId })).rejects.toThrow();
    expect(await paused(projectId)).toBe("e2b:a");
  });

  test("of two tabs one gets it", async () => {
    const { projectId, pause, claim, paused } = await setup();
    await pause(projectId, "e2b:a");
    expect(await Promise.all([claim(projectId, "e2b:a", "tab_1"), claim(projectId, "e2b:a", "tab_2")])).toEqual(["claimed", "gone"]);
    expect(await paused(projectId)).toBeNull();
  });

  test("a boot that finds the pause in progress is told to wait, and changes nothing", async () => {
    const { projectId, start, finish, claim, paused } = await setup();
    await start(projectId, "e2b:a");
    expect(await paused(projectId)).toBe("e2b:a");
    expect(await claim(projectId, "e2b:a")).toBe("pausing");
    expect(await finish("e2b:a")).toBe(true);
    expect(await claim(projectId, "e2b:a")).toBe("claimed");
  });

  test("a doubled leave, or a late one of an earlier boot, pauses nothing", async () => {
    const { projectId, start, pause, claim, paused } = await setup();
    await pause(projectId, "e2b:a");
    expect(await start(projectId, "e2b:a")).toBe(false);
    await claim(projectId, "e2b:a", "boot_2");
    expect(await start(projectId, "e2b:a", "boot_1")).toBe(false);
    expect(await paused(projectId)).toBeNull();
    // The newer boot's own leave does.
    await pause(projectId, "e2b:a", "boot_2");
    expect(await paused(projectId)).toBe("e2b:a");
  });

  test("a leave must come from the boot that made the sandbox", async () => {
    const { projectId, start } = await setup();
    expect(await start(projectId, "e2b:a", "someone else's")).toBe(false);
  });

  test("keeps three per user, the oldest goes first, and one per project", async () => {
    const { newProject, projectId, pause, due, paused } = await setup();
    await pause(projectId, "e2b:1");
    for (const id of ["e2b:2", "e2b:3"]) await pause(await newProject(), id);
    expect(await due()).toEqual([]);
    await pause(await newProject(), "e2b:4");
    expect(await due()).toEqual(["e2b:1"]);
    expect(await paused(projectId)).toBeNull();

    const { projectId: other, pause: pauseOther, due: dueOther, paused: pausedOther } = await setup();
    await pauseOther(other, "e2b:x");
    await pauseOther(other, "e2b:y");
    expect(await dueOther()).toEqual(["e2b:x"]);
    expect(await pausedOther(other)).toBe("e2b:y");
  });

  test("is due after 7 days, and then can't be claimed", async () => {
    const { projectId, pause, due, claim } = await setup();
    await pause(projectId, "e2b:a");
    vi.advanceTimersByTime(PAUSED_PREVIEW_TTL_MS - 1);
    expect(await due()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(await due()).toEqual(["e2b:a"]);
    expect(await claim(projectId, "e2b:a")).toBe("gone");
  });

  test("an env change, a project delete and a Restart make it due, also while it is being paused", async () => {
    const { t, projectId, newProject, pause, start, finish, due, paused } = await setup();
    await pause(projectId, "e2b:env");
    await t.mutation(api.system.setSecretEnvVar, {
      internalKey, projectId, ownerId: ALICE, key: "API_KEY", secretRef: "ref", maskedPreview: "x", source: "manual",
      kekProvider: "local", kekKeyId: "k1", wrappedDek: "dek", ciphertext: "ct", iv: "iv", authTag: "tag",
    });
    expect(await due()).toEqual(["e2b:env"]);

    const deleted = await newProject();
    await start(deleted, "e2b:deleted");
    await t.withIdentity({ subject: ALICE }).mutation(api.projects.remove, { id: deleted });
    expect(await finish("e2b:deleted")).toBe(false);
    expect(await due()).toContain("e2b:deleted");

    const restarted = await newProject();
    await pause(restarted, "e2b:restarted");
    await t.mutation(api.pausedPreviews.discard, { internalKey, ownerId: ALICE, projectId: restarted });
    expect(await paused(restarted)).toBeNull();
    expect(await due()).toContain("e2b:restarted");
  });

  test("stays due until a kill worked, and one that fails waits behind the others", async () => {
    const { t, projectId, newProject, pause, due, recordKill } = await setup();
    await pause(projectId, "e2b:a");
    await pause(await newProject(), "e2b:b");
    vi.advanceTimersByTime(PAUSED_PREVIEW_TTL_MS + 1);
    await recordKill("e2b:a", false);
    expect(await due()).toEqual(["e2b:b", "e2b:a"]);
    await recordKill("e2b:a", true);
    await recordKill("e2b:b", true);
    expect(await t.run((ctx) => ctx.db.query("pausedPreviews").collect())).toEqual([]);
  });

  test("with pausing turned off every paused one is due, not one that is in use", async () => {
    const { projectId, newProject, pause, claim, due } = await setup();
    await pause(projectId, "e2b:in-use");
    await claim(projectId, "e2b:in-use");
    await pause(await newProject(), "e2b:paused");
    expect(await due(true)).toEqual(["e2b:paused"]);
  });
});
