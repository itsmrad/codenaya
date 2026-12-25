// @vitest-environment edge-runtime
/// <reference types="vite/client" />
/** Pinned pages (#349): who can see and change them, and when their pictures go. */
import type { FunctionArgs } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import { createCheckpoint } from "./checkpoints";
import { deleteProjectBatch } from "./projectCascade";
import schema from "./schema";
import { MAX_PINNED_PAGES } from "../src/features/pinned-pages/pinned-pages";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "key";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const setup = async () => {
  const t = convexTest(schema, modules);
  const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId: "alice", updatedAt: 1 }));
  const upload = (contentType = "image/jpeg") => t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([new Uint8Array(16)]));
    await ctx.db.patch(storageId as unknown as Id<"chatImages">, { contentType } as never);
    return storageId;
  });
  const start = (path = "/", ownerId = "alice") => t.mutation(api.pinnedPages.start, { internalKey, ownerId, projectId, path });
  const finish = (pinId: Id<"pinnedPages">, result: { pictureId: Id<"_storage"> } | { note: string }) =>
    t.mutation(api.pinnedPages.finish, { internalKey, pinId, result });
  const pinned = async (path = "/") => {
    const pinId = (await start(path))!;
    const pictureId = await upload();
    expect(await finish(pinId, { pictureId })).toBe(true);
    return { pinId, pictureId };
  };
  const isStored = (id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);
  const wanted = (pinId: Id<"pinnedPages">) => t.query(api.pinnedPages.wanted, { internalKey, pinId });
  return { t, alice: t.withIdentity({ subject: "alice" }), bob: t.withIdentity({ subject: "bob" }), projectId, upload, start, finish, pinned, isStored, wanted };
};

test("pins a page and shows its picture to the owner only", async () => {
  const { t, alice, bob, projectId, pinned } = await setup();
  const { pinId } = await pinned("/pricing?a=1");
  expect(await alice.query(api.pinnedPages.list, { projectId })).toEqual([
    { _id: pinId, path: "/pricing", state: "ready", takenAt: expect.any(Number), pictureUrl: expect.any(String) },
  ]);
  await expect(bob.query(api.pinnedPages.list, { projectId })).rejects.toThrow();
  await expect(t.query(api.pinnedPages.list, { projectId })).rejects.toThrow();
});

test("lets nobody else pin or unpin, and needs the key", async () => {
  const { t, bob, start, pinned, isStored, wanted, projectId } = await setup();
  const { pinId, pictureId } = await pinned();
  await expect(start("/a", "bob")).rejects.toThrow();
  await expect(bob.mutation(api.pinnedPages.remove, { pinId })).rejects.toThrow();
  await expect(t.mutation(api.pinnedPages.start, { internalKey: "no", ownerId: "alice", projectId, path: "/" })).rejects.toThrow();
  await expect(t.mutation(api.pinnedPages.finish, { internalKey: "no", pinId, result: { note: "x" } })).rejects.toThrow();
  await expect(t.query(api.pinnedPages.wanted, { internalKey: "no", pinId })).rejects.toThrow();
  expect(await isStored(pictureId)).toBe(true);
  expect(await wanted(pinId)).toBeNull();
});

test("refuses another host's address and one page too many", async () => {
  const { start } = await setup();
  await expect(start("//example.com")).rejects.toThrow("Not a page of the app");
  for (let page = 0; page < MAX_PINNED_PAGES; page++) await start(`/${page}`);
  await expect(start("/more")).rejects.toThrow("Unpin one first");
  // Those there are can still be asked for.
  expect(await start("/0")).toBeNull();
});

test("a new picture takes the place of the old one, which stays when there is none", async () => {
  const { alice, projectId, pinned, start, finish, upload, isStored } = await setup();
  const { pinId, pictureId } = await pinned();
  expect(await start("/")).toBe(pinId);
  await finish(pinId, { note: "The page stays blank." });
  const [pin] = await alice.query(api.pinnedPages.list, { projectId });
  expect(pin).toMatchObject({ state: "failed", note: "The page stays blank.", pictureUrl: expect.any(String) });

  await start("/");
  const second = await upload();
  await finish(pinId, { pictureId: second });
  expect([await isStored(pictureId), await isStored(second)]).toEqual([false, true]);
  expect((await alice.query(api.pinnedPages.list, { projectId }))[0]).not.toHaveProperty("note");
});

test("takes no file that is no picture, or that belongs to something else", async () => {
  const { start, finish, upload, pinned } = await setup();
  const { pictureId } = await pinned("/a");
  const pinId = (await start("/b"))!;
  expect(await finish(pinId, { pictureId: await upload("text/html") })).toBe(false);
  await expect(finish(pinId, { pictureId })).rejects.toThrow();
});

test("a picture is no longer wanted once the page is unpinned or the project is being deleted", async () => {
  const { t, alice, projectId, start, wanted, finish, upload } = await setup();
  const [first, second] = [(await start("/a"))!, (await start("/b"))!];
  expect(await wanted(first)).toEqual({ projectId, path: "/a" });
  await alice.mutation(api.pinnedPages.remove, { pinId: first });
  expect(await wanted(first)).toBeNull();
  expect(await finish(first, { pictureId: await upload() })).toBe(false);
  await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1 }));
  expect(await wanted(second)).toBeNull();
});

test("the picture goes with the pin and with the project", async () => {
  const { t, alice, projectId, pinned, isStored } = await setup();
  const [first, second] = [await pinned("/a"), await pinned("/b")];
  await alice.mutation(api.pinnedPages.remove, { pinId: first.pinId });
  expect([await isStored(first.pictureId), await isStored(second.pictureId)]).toEqual([false, true]);
  while (!(await t.run((ctx) => deleteProjectBatch(ctx, projectId))));
  expect(await isStored(second.pictureId)).toBe(false);
  expect(await t.run((ctx) => ctx.db.query("pinnedPages").collect())).toEqual([]);
});

test("never goes into a copy, a fork, a share link or a remix", async () => {
  const { t, alice, bob, projectId, pinned } = await setup();
  await t.run((ctx) => ctx.db.insert("files", { projectId, name: "index.html", type: "file", content: "<p>hi</p>", updatedAt: 1 }));
  const { pictureId } = await pinned();
  const checkpointId = await t.run((ctx) => createCheckpoint(ctx, { projectId, label: "First" }));
  await alice.mutation(api.projects.duplicate, { id: projectId });
  await alice.mutation(api.projects.forkFromCheckpoint, { checkpointId });
  const token = await alice.action(api.projects.createShareLink, { projectId, options: { mode: "snapshot", minutes: 0 } });
  await bob.mutation(api.projects.remixShared, { token });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const holders = await t.run(async (ctx) => {
    const found: string[] = [];
    for (const table of Object.keys(schema.tables) as TableNames[]) {
      for (const row of await ctx.db.query(table).collect()) if (JSON.stringify(row).includes(pictureId)) found.push(table);
    }
    return found;
  });
  expect(holders).toEqual(["pinnedPages"]);
});

const withRun = async () => {
  const base = await setup();
  const { t, projectId } = base;
  const run = () => t.run(async (ctx) => {
    const conversationId = (await ctx.db.query("conversations").first())?._id
      ?? await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    return await ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "Done", status: "completed" });
  });
  const begin = (messageId: Id<"messages">) => t.mutation(api.pinnedPages.startComparison, { internalKey, messageId });
  const comparison = (messageId: Id<"messages">) => t.query(api.pinnedPages.comparison, { internalKey, messageId });
  const end = (messageId: Id<"messages">, pages: FunctionArgs<typeof api.pinnedPages.finishComparison>["pages"], note?: string) =>
    t.mutation(api.pinnedPages.finishComparison, { internalKey, messageId, pages, note });
  const shown = async (messageId: Id<"messages">) => {
    const { conversationId } = (await t.run((ctx) => ctx.db.get("messages", messageId)))!;
    return (await base.alice.query(api.conversations.getMessages, { conversationId })).find(({ _id }) => _id === messageId)!;
  };
  return { ...base, run, begin, comparison, end, shown };
};

test("compares nothing without a picture to compare with, or for a run that is not over", async () => {
  const { t, run, begin, start, pinned, comparison, shown } = await withRun();
  const messageId = await run();
  expect(await begin(messageId)).toBeNull();
  await start("/new");
  expect(await begin(messageId)).toBeNull();
  expect(await shown(messageId)).not.toHaveProperty("pinCheck");
  await pinned("/a");
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "processing" }));
  expect(await begin(messageId)).toBeNull();
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
  expect(await begin(messageId)).toBe("alice");
  expect((await comparison(messageId))?.pins.map(({ path }) => path)).toEqual(["/a"]);
  await expect(t.query(api.pinnedPages.comparison, { internalKey: "no", messageId })).rejects.toThrow();
  await expect(t.mutation(api.pinnedPages.startComparison, { internalKey: "no", messageId })).rejects.toThrow();
  await expect(t.mutation(api.pinnedPages.finishComparison, { internalKey: "no", messageId, pages: [] })).rejects.toThrow();
});

test("keeps only the newest picture that differed; an older run keeps its words", async () => {
  const { run, begin, end, shown, pinned, upload, isStored } = await withRun();
  const { pinId, pictureId: pinnedId } = await pinned("/a");
  const [first, second] = [await run(), await run()];
  const [one, two] = [await upload(), await upload()];
  await begin(first);
  expect(await end(first, [{ pinId, pinnedId, result: "changed", pictureId: one }])).toBe(true);
  expect(await shown(first)).toMatchObject({
    pinCheck: { state: "done", pages: [{ path: "/a", result: "changed" }] },
    pinPictures: [{ pinId, before: expect.any(String), after: expect.any(String) }],
  });
  // Over already.
  expect(await end(first, [])).toBe(false);

  await begin(second);
  await end(second, [{ pinId, pinnedId, result: "changed", pictureId: two }]);
  expect([await isStored(pinnedId), await isStored(one), await isStored(two)]).toEqual([true, false, true]);
  expect(await shown(first)).toMatchObject({ pinCheck: { pages: [{ result: "changed" }] } });
  expect(await shown(first)).not.toHaveProperty("pinPictures");
  expect(await shown(second)).toHaveProperty("pinPictures");
});

test("the differing picture goes with a new pinned one, the pin and the project", async () => {
  const { t, alice, projectId, run, begin, end, start, finish, pinned, upload, isStored } = await withRun();
  const pins = [await pinned("/a"), await pinned("/b"), await pinned("/c")];
  const differing = [await upload(), await upload(), await upload()];
  const messageId = await run();
  await begin(messageId);
  await end(messageId, pins.map(({ pinId, pictureId }, index) => ({ pinId, pinnedId: pictureId, result: "changed" as const, pictureId: differing[index] })));
  await start("/a");
  await finish(pins[0].pinId, { pictureId: await upload() });
  await alice.mutation(api.pinnedPages.remove, { pinId: pins[1].pinId });
  expect(await Promise.all(differing.map(isStored))).toEqual([false, false, true]);
  while (!(await t.run((ctx) => deleteProjectBatch(ctx, projectId))));
  expect(await isStored(differing[2])).toBe(false);
});

test("says nothing about a page that was unpinned or pinned anew meanwhile, and keeps no picture of it", async () => {
  const { alice, run, begin, comparison, end, shown, start, finish, pinned, upload, isStored } = await withRun();
  const [gone, anew] = [await pinned("/a"), await pinned("/b")];
  const messageId = await run();
  await begin(messageId);
  await alice.mutation(api.pinnedPages.remove, { pinId: gone.pinId });
  await start("/b");
  // Nobody waits for it now, so the job ends its sandbox.
  expect(await comparison(messageId)).toBeNull();
  await finish(anew.pinId, { pictureId: await upload() });
  const uploads = [await upload(), await upload()];
  expect(await end(messageId, [gone, anew].map(({ pinId, pictureId }, index) =>
    ({ pinId, pinnedId: pictureId, result: "changed" as const, pictureId: uploads[index] })))).toBe(true);
  expect((await shown(messageId)).pinCheck).toEqual({ state: "done", pages: [] });
  expect(await Promise.all(uploads.map(isStored))).toEqual([false, false]);
});

test("knows when the files are no longer the run's", async () => {
  const { t, projectId, run, begin, comparison, pinned } = await withRun();
  await pinned("/a");
  await t.run((ctx) => createCheckpoint(ctx, { projectId, label: "Before" }));
  vi.advanceTimersByTime(1000);
  const messageId = await run();
  await begin(messageId);
  await t.run((ctx) => createCheckpoint(ctx, { projectId, messageId, label: "This run" }));
  expect((await comparison(messageId))?.superseded).toBe(false);
  vi.advanceTimersByTime(1000);
  await t.run((ctx) => createCheckpoint(ctx, { projectId, label: "Before a restore" }));
  expect((await comparison(messageId))?.superseded).toBe(true);
});
