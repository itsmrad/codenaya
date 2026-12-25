// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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
  const { projectId, newProject, upload, save, cards } = await setup();
  const bobs = await newProject(BOB);
  await save(projectId, await upload());
  expect([...(await cards(BOB))]).toEqual([[bobs, undefined]]);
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
