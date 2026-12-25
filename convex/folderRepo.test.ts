// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const OWN = { repo: "octocat/site", branch: "main", lastSyncedSha: "s0", lastSyncedAt: 1 };
const API = { repo: "octocat/api", branch: "main", lastSyncedSha: "a0", lastSyncedAt: 1 };

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** A project linked to octocat/site, with index.html and src/app.ts. */
async function setup() {
  const t = convexTest(schema, modules);
  const projectId = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "alice", updatedAt: 1, githubSync: OWN });
    await ctx.db.insert("files", { projectId, name: "index.html", type: "file", content: "home", updatedAt: 1 });
    const src = await ctx.db.insert("files", { projectId, name: "src", type: "folder", updatedAt: 1 });
    await ctx.db.insert("files", { projectId, name: "app.ts", type: "file", content: "app", parentId: src, updatedAt: 1 });
    return projectId;
  });
  return { t, projectId, alice: t.withIdentity({ subject: "alice" }), bob: t.withIdentity({ subject: "bob" }) };
}
type T = Awaited<ReturnType<typeof setup>>["t"];

const checkpoint = (t: T, projectId: Id<"projects">) =>
  t.mutation(api.githubSync.createPullCheckpoint, { internalKey, projectId, label: "Before" });

/** Imports octocat/api into "api": server.ts, lib/db.ts and a private file. */
async function add(t: T, projectId: Id<"projects">) {
  const job = { internalKey, projectId, checkpointId: await checkpoint(t, projectId) };
  await t.mutation(api.folderRepo.link, { ...job, name: "api", sync: API, count: 4 });
  await t.mutation(api.folderRepo.writeFiles, {
    ...job,
    entries: [
      { path: "lib", type: "folder" },
      { path: "lib/db.ts", type: "file", content: "db" },
      { path: "server.ts", type: "file", content: "server" },
      { path: ".env", type: "file", content: "KEY=1" },
    ],
  });
  await t.mutation(api.folderRepo.finish, job);
  return job;
}

const project = async (t: T, projectId: Id<"projects">) => (await t.run((ctx) => ctx.db.get("projects", projectId)))!;
const names = async (t: T, projectId: Id<"projects">) =>
  (await t.run((ctx) => ctx.db.query("files").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect()))
    .map(({ name }) => name).sort();
const sent = async (t: T, projectId: Id<"projects">, withFolderRepo?: boolean) =>
  (await t.query(api.files.getTransferFiles, { internalKey, projectId, ...(withFolderRepo && { withFolderRepo }) })).map(({ name }) => name).sort();
const folderFiles = async (t: T, projectId: Id<"projects">) =>
  (await t.query(api.folderRepo.files, { internalKey, projectId }))?.files.map(({ path, content }) => [path, content]).sort();
const rename = async (t: T, projectId: Id<"projects">, name: string) => {
  const { folderRepo } = await project(t, projectId);
  await t.run((ctx) => ctx.db.patch("files", folderRepo!.folderId, { name }));
};

test("the folder's files go to its own repository and never to the project's", async () => {
  const { t, projectId } = await setup();
  await add(t, projectId);
  expect(await sent(t, projectId)).toEqual(["app.ts", "index.html", "src"]);
  expect(await folderFiles(t, projectId)).toEqual([["lib/db.ts", "db"], ["server.ts", "server"]]);
  expect(await project(t, projectId)).toMatchObject({ githubSync: OWN, folderRepo: { path: "api", sync: API, ready: true } });

  // Still so under another name, and in a checkpoint.
  await rename(t, projectId, "backend");
  expect(await sent(t, projectId)).toEqual(["app.ts", "index.html", "src"]);
  expect((await folderFiles(t, projectId))?.length).toBe(2);
  const rows = await t.query(api.system.getCheckpointFilesWithUrls, {
    internalKey, projectId, checkpointId: await checkpoint(t, projectId),
  });
  expect(rows.map(({ path }) => path).sort()).toEqual(["index.html", "src", "src/app.ts"]);

  // A published site needs both sides.
  expect(await sent(t, projectId, true)).toContain("server.ts");
});

test("an import that stopped halfway is kept from both repositories", async () => {
  const { t, projectId } = await setup();
  const job = { internalKey, projectId, checkpointId: await checkpoint(t, projectId) };
  const args = { ...job, name: "api", sync: API, count: 1 };
  await t.mutation(api.folderRepo.link, args);
  // A retry of the same import goes on in the same folder.
  await t.mutation(api.folderRepo.link, args);
  await t.mutation(api.folderRepo.writeFiles, { ...job, entries: [{ path: "a.ts", type: "file", content: "a" }] });
  expect(await sent(t, projectId)).not.toContain("a.ts");
  expect(await t.query(api.folderRepo.files, { internalKey, projectId })).toBeNull();

  // A cancel ends its right to write.
  await t.mutation(api.system.updateExportStatus, { internalKey, projectId, status: "cancelled" });
  await expect(
    t.mutation(api.folderRepo.writeFiles, { ...job, entries: [{ path: "b.ts", type: "file", content: "b" }] }),
  ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  await expect(t.mutation(api.folderRepo.finish, job)).rejects.toMatchObject({ data: { code: "CONFLICT" } });
});

test("refuses a name in use, the project's own repository, a third one and too many files", async () => {
  const { t, projectId } = await setup();
  const job = { internalKey, projectId, checkpointId: await checkpoint(t, projectId) };
  const link = (args: object) => t.mutation(api.folderRepo.link, { ...job, name: "api", sync: API, count: 1, ...args });
  await expect(link({ name: "SRC" })).rejects.toMatchObject({ data: { message: expect.stringContaining("already has SRC") } });
  await expect(link({ sync: { ...API, repo: "Octocat/Site" } })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  await expect(link({ count: 1997 })).rejects.toMatchObject({ data: { code: "LIMIT_EXCEEDED" } });
  expect((await project(t, projectId)).folderRepo).toBeUndefined();
  await link({});
  await expect(link({ name: "other" })).rejects.toMatchObject({ data: { message: expect.stringContaining("Remove it first") } });
});

test("a pull of the project's repository keeps the folder and can't write into it", async () => {
  const { t, projectId } = await setup();
  await add(t, projectId);
  const job = { internalKey, projectId, checkpointId: await checkpoint(t, projectId) };
  const pull = (path: string, type: "file" | "folder" = "file") =>
    t.mutation(api.githubSync.applyPulledFiles, { ...job, entries: [], tree: [{ path, type }] });
  for (const [path, type] of [["api", "folder"], ["api/server.ts", "file"], ["api", "file"]] as const) {
    await expect(pull(path, type)).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  }
  await expect(
    t.mutation(api.githubSync.applyPulledFiles, { ...job, entries: [{ path: "api/x.ts", type: "file", content: "x" }] }),
  ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  expect(await names(t, projectId)).toContain("index.html");

  await pull("index.html");
  // Gone on GitHub: src. Kept: everything in the folder, the private file too.
  expect(await names(t, projectId)).toEqual([".env", "api", "db.ts", "index.html", "lib", "server.ts"]);
});

test("discarding a change never touches the folder", async () => {
  const { t, projectId } = await setup();
  await add(t, projectId);
  await expect(
    t.mutation(api.githubSync.discardFileChange, { internalKey, projectId, path: "api/server.ts" }),
  ).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  expect(await names(t, projectId)).toContain("server.ts");
});

test("sends nothing while the folder is gone, and finds it again after an undo", async () => {
  const { t, projectId, alice } = await setup();
  await add(t, projectId);
  const before = await checkpoint(t, projectId);
  const { folderRepo } = await project(t, projectId);
  await t.run((ctx) => ctx.db.delete("files", folderRepo!.folderId));
  await expect(sent(t, projectId)).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  await expect(folderFiles(t, projectId)).rejects.toMatchObject({ data: { code: "CONFLICT" } });

  await alice.mutation(api.checkpoints.restore, { checkpointId: before });
  expect(await sent(t, projectId)).toEqual(["app.ts", "index.html", "src"]);
  expect((await folderFiles(t, projectId))?.length).toBe(2);
});

test("saves a push only over the sync point it started from", async () => {
  const { t, projectId } = await setup();
  await add(t, projectId);
  const save = (sha: string) =>
    t.mutation(api.folderRepo.saveSync, {
      internalKey, projectId, folder: "api", expected: API, sync: { ...API, lastSyncedSha: sha },
    });
  await save("a1");
  await expect(save("a2")).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  expect((await project(t, projectId)).folderRepo?.sync.lastSyncedSha).toBe("a1");
});

test("removing it deletes the folder after a checkpoint; another user is refused", async () => {
  const { t, projectId, alice, bob } = await setup();
  await add(t, projectId);
  await expect(bob.mutation(api.folderRepo.remove, { projectId })).rejects.toThrow();
  await expect(t.mutation(api.folderRepo.remove, { projectId })).rejects.toThrow();
  await t.run((ctx) => ctx.db.patch("projects", projectId, { exportStatus: "exporting" }));
  await expect(alice.mutation(api.folderRepo.remove, { projectId })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  await t.run((ctx) => ctx.db.patch("projects", projectId, { exportStatus: undefined }));
  expect(await names(t, projectId)).toContain("server.ts");

  await alice.mutation(api.folderRepo.remove, { projectId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await names(t, projectId)).toEqual(["app.ts", "index.html", "src"]);
  expect((await project(t, projectId)).folderRepo).toBeUndefined();
  const [saved] = await alice.query(api.checkpoints.list, { projectId });
  expect(saved.label).toBe("Before removing octocat/api");
});

test("a restore says so when it brings the removed folder back, to its owner only", async () => {
  const { t, projectId, alice, bob } = await setup();
  const before = await checkpoint(t, projectId);
  await add(t, projectId);
  const during = await checkpoint(t, projectId);
  const oldRepository = async (checkpointId: Id<"checkpoints">) =>
    (await alice.query(api.checkpoints.restoreInfo, { checkpointId })).oldRepository;
  expect(await oldRepository(during)).toBeNull();

  await alice.mutation(api.folderRepo.remove, { projectId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await oldRepository(during)).toEqual({ repo: "octocat/api", path: "api", sendsTo: "octocat/site" });
  expect(await oldRepository(before)).toBeNull();
  await expect(bob.query(api.checkpoints.restoreInfo, { checkpointId: during })).rejects.toThrow(/Unauthorized/);
  await expect(t.query(api.checkpoints.restoreInfo, { checkpointId: during })).rejects.toThrow(/Unauthorized/);

  // Another repository in the same folder is where they would go now.
  const link = { folderId: (await t.run((ctx) => ctx.db.query("files").first()))!._id, path: "api", ready: true };
  await t.run((ctx) => ctx.db.patch("projects", projectId, { folderRepo: { ...link, sync: { ...API, repo: "octocat/other" } } }));
  expect(await oldRepository(during)).toMatchObject({ sendsTo: "octocat/other" });
  await t.run((ctx) => ctx.db.patch("projects", projectId, { folderRepo: undefined, githubSync: undefined }));
  expect(await oldRepository(during)).toMatchObject({ sendsTo: null });
});

test("the job's functions need the internal key", async () => {
  const { t, projectId } = await setup();
  await expect(t.query(api.folderRepo.files, { internalKey: "wrong", projectId })).rejects.toThrow();
  await expect(
    t.mutation(api.folderRepo.saveSync, { internalKey: "wrong", projectId, folder: "api", sync: API, expected: API }),
  ).rejects.toThrow();
});
