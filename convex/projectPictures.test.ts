// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createCheckpoint, deleteCheckpoint } from "./checkpoints";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const setup = async () => {
  const t = convexTest(schema, modules);
  const newProject = (ownerId = ALICE) =>
    t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 0 }));
  // convex-test leaves contentType unset; the real upload sets it.
  const upload = (contentType = "image/jpeg") => t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([crypto.getRandomValues(new Uint8Array(16))]));
    await ctx.db.patch(storageId as unknown as Id<"chatImages">, { contentType } as never);
    return storageId;
  });
  const save = (projectId: Id<"projects">, storageId: Id<"_storage">, key = internalKey) =>
    t.mutation(api.projectPictures.saveCover, { internalKey: key, projectId, storageId });
  const blobs = async () => (await t.run((ctx) => ctx.db.system.query("_storage").collect())).map(({ _id }) => _id);
  const cards = async (subject = ALICE) => {
    const projects = await t.withIdentity({ subject }).query(api.projects.get, {});
    return new Map(projects.map(({ _id, coverUrl }) => [_id, coverUrl]));
  };
  return { t, newProject, upload, save, blobs, cards, projectId: await newProject() };
};

test("a card gets its project's newest picture, and the one before is deleted", async () => {
  const { projectId, newProject, upload, save, blobs, cards } = await setup();
  const without = await newProject();
  expect(await save(projectId, await upload())).toBe(true);
  const first = (await cards()).get(projectId);
  expect(first).toEqual(expect.any(String));
  const second = await upload();
  expect(await save(projectId, second)).toBe(true);
  expect((await cards()).get(projectId)).not.toBe(first);
  expect((await cards()).get(without)).toBeUndefined();
  expect(await blobs()).toEqual([second]);
});

test("nobody else is given it", async () => {
  const { t, projectId, newProject, upload, save, cards } = await setup();
  const bobs = await newProject(BOB);
  await save(projectId, await upload());
  expect([...(await cards(BOB))]).toEqual([[bobs, undefined]]);
  const cover = (subject: string, id = projectId) => t.withIdentity({ subject }).query(api.projectPictures.cover, { projectId: id });
  expect(await cover(ALICE)).toBe((await cards()).get(projectId));
  expect(await cover(BOB, bobs)).toBeNull();
  await expect(cover(BOB)).rejects.toThrow();
  await expect(t.query(api.projectPictures.cover, { projectId })).rejects.toThrow();
});

test("refuses a wrong key, another type, a blob that is in use and a project being deleted", async () => {
  const { t, projectId, newProject, upload, save } = await setup();
  const picture = await upload();
  await expect(save(projectId, picture, "wrong")).rejects.toThrow();
  expect(await save(projectId, await upload("text/html"))).toBe(false);
  await save(projectId, picture);
  await expect(save(await newProject(), picture)).rejects.toThrow("Upload not found");
  await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1 }));
  expect(await save(projectId, await upload())).toBe(false);
});

test("goes with its project", async () => {
  vi.useFakeTimers();
  const { t, projectId, upload, save, blobs } = await setup();
  await save(projectId, await upload());
  await t.withIdentity({ subject: ALICE }).mutation(api.projects.remove, { id: projectId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await t.run((ctx) => ctx.db.query("projectPictures").collect())).toEqual([]);
  expect(await blobs()).toEqual([]);
});

test("a checkpoint keeps the picture of its moment, and a restore goes back to it", async () => {
  vi.useFakeTimers();
  const { t, projectId, upload, save, blobs } = await setup();
  const alice = t.withIdentity({ subject: ALICE });
  const snapshot = () => t.mutation(api.githubSync.createPullCheckpoint, { internalKey, projectId, label: "Before" });
  const picture = async (checkpointId: Id<"checkpoints">) =>
    (await alice.query(api.checkpoints.restoreInfo, { checkpointId })).picture;
  const cover = () => t.run((ctx) => ctx.db.query("projectPictures").first());

  const none = await snapshot();
  const [first, second] = [await upload(), await upload()];
  await save(projectId, first);
  const takenAt = (await cover())!.takenAt;
  const old = await snapshot();
  vi.advanceTimersByTime(1000);
  await save(projectId, second);
  expect(await picture(none)).toBeNull();
  expect(await picture(old)).toEqual({ url: expect.any(String), takenAt });
  expect(await blobs()).toEqual([first, second]);

  const undo = await alice.mutation(api.checkpoints.restore, { checkpointId: old });
  expect(await cover()).toMatchObject({ storageId: first, takenAt });
  await alice.mutation(api.checkpoints.restore, { checkpointId: none });
  expect(await cover()).toBeNull();
  await alice.mutation(api.checkpoints.restore, { checkpointId: undo });
  expect(await cover()).toMatchObject({ storageId: second });
});

test("a checkpoint's picture goes with the last one that shows it", async () => {
  vi.useFakeTimers();
  const { t, projectId, upload, save, blobs } = await setup();
  const [first, second] = [await upload(), await upload()];
  await save(projectId, first);
  const ids = await t.run(async (ctx) => [
    await createCheckpoint(ctx, { projectId, label: "1" }), await createCheckpoint(ctx, { projectId, label: "2" }),
  ]);
  await save(projectId, second);
  const drop = (id: Id<"checkpoints">) => t.run(async (ctx) => deleteCheckpoint(ctx, (await ctx.db.get("checkpoints", id))!));
  await drop(ids[0]);
  expect(await blobs()).toEqual([first, second]);
  await drop(ids[1]);
  expect(await blobs()).toEqual([second]);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});

test("the owner gets the pictures of all versions, and equal ones have one address", async () => {
  const { t, projectId, upload, save } = await setup();
  const alice = t.withIdentity({ subject: ALICE });
  const snapshot = (label: string) => t.run((ctx) => createCheckpoint(ctx, { projectId, label }));
  await snapshot("none");
  expect(await alice.query(api.checkpoints.pictures, { projectId })).toEqual({ now: null, versions: [] });
  await save(projectId, await upload());
  const [a, b] = [await snapshot("a"), await snapshot("b")];
  await save(projectId, await upload());
  const { now, versions } = await alice.query(api.checkpoints.pictures, { projectId });
  expect(versions.map(({ checkpointId }) => checkpointId)).toEqual([b, a]);
  expect(versions[0].url).toBe(versions[1].url);
  expect(now).toEqual({ url: expect.any(String), takenAt: expect.any(Number) });
  expect(now!.url).not.toBe(versions[0].url);

  await expect(t.withIdentity({ subject: BOB }).query(api.checkpoints.pictures, { projectId })).rejects.toThrow(/Unauthorized/);
  await expect(t.query(api.checkpoints.pictures, { projectId })).rejects.toThrow(/Unauthorized/);
});
