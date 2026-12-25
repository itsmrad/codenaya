// @vitest-environment edge-runtime
/// <reference types="vite/client" />
/** The pictures of a run's points (#348): who can open them, where they never go, and when they go. */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { createCheckpoint } from "./checkpoints";
import { deleteProjectBatch } from "./projectCascade";
import schema from "./schema";
import { MAX_PICTURED_RUNS } from "../src/features/conversations/proof-points";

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
  const { projectId, conversationId } = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "alice", updatedAt: 1 });
    await ctx.db.insert("files", { projectId, name: "index.html", type: "file", content: "<p>hi</p>", updatedAt: 1 });
    return { projectId, conversationId: await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 }) };
  });
  const upload = (contentType = "image/jpeg") => t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([new Uint8Array(16)]));
    await ctx.db.patch(storageId as unknown as Id<"chatImages">, { contentType } as never);
    return storageId;
  });
  const reply = () => t.run((ctx) => ctx.db.insert("messages", {
    projectId, conversationId, role: "assistant", content: "", status: "processing",
    proofPoints: [{ text: "It shows a form", status: "unchecked" }],
  }));
  const finish = (messageId: Id<"messages">, pictureId?: Id<"_storage">) =>
    t.mutation(api.proofPoints.finish, { internalKey, messageId, results: [{ status: "verified", steps: ['Look for "Name"'], ...(pictureId ? { pictureId } : {}) }] });
  const isStored = (id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get("_storage", id)) !== null);
  const point = async (id: Id<"messages">) => (await t.run((ctx) => ctx.db.get("messages", id)))?.proofPoints?.[0];
  const pictured = async () => {
    const messageId = await reply();
    const pictureId = await upload();
    expect(await finish(messageId, pictureId)).toBe(true);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "completed" }));
    vi.advanceTimersByTime(1_000);
    return { messageId, pictureId };
  };
  return { t, alice: t.withIdentity({ subject: "alice" }), bob: t.withIdentity({ subject: "bob" }), projectId, conversationId, upload, reply, finish, isStored, point, pictured };
};

/** Every table with a row that names the picture. */
const holders = (t: Awaited<ReturnType<typeof setup>>["t"], id: string) => t.run(async (ctx) => {
  const found: string[] = [];
  for (const table of Object.keys(schema.tables) as TableNames[]) {
    const rows: Doc<TableNames>[] = await ctx.db.query(table).collect();
    if (rows.some((row) => JSON.stringify(row).includes(id))) found.push(table);
  }
  return found.sort();
});

test("puts the result on the running reply, with an address only its owner is given", async () => {
  const { alice, bob, t, conversationId, pictured } = await setup();
  await pictured();
  const [message] = await alice.query(api.conversations.getMessages, { conversationId }) as Array<Doc<"messages"> & { proofPictureUrls?: unknown[] }>;
  expect(message.proofPoints).toMatchObject([{ text: "It shows a form", status: "verified", steps: ['Look for "Name"'] }]);
  expect(message.proofPictureUrls).toEqual([expect.any(String)]);
  await expect(bob.query(api.conversations.getMessages, { conversationId })).rejects.toThrow();
  await expect(t.query(api.conversations.getMessages, { conversationId })).rejects.toThrow();
});

test("takes nothing for an ended reply, another number of points, a wrong key or a file that is no picture", async () => {
  const { t, reply, finish, upload, point } = await setup();
  const messageId = await reply();
  expect(await finish(messageId, await upload("text/html"))).toBe(false);
  expect(await t.mutation(api.proofPoints.finish, { internalKey, messageId, results: [] })).toBe(false);
  await expect(t.mutation(api.proofPoints.finish, { internalKey: "no", messageId, results: [{ status: "verified" }] })).rejects.toThrow();
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "cancelled" }));
  expect(await finish(messageId, await upload())).toBe(false);
  expect(await point(messageId)).toEqual({ text: "It shows a form", status: "unchecked" });
});

test("refuses a picture that belongs to something else", async () => {
  const { reply, finish, pictured } = await setup();
  const { pictureId } = await pictured();
  await expect(finish(await reply(), pictureId)).rejects.toThrow();
});

test("a second check of a run takes the place of the first, picture included", async () => {
  const { reply, finish, upload, isStored, point } = await setup();
  const messageId = await reply();
  const [first, second] = [await upload(), await upload()];
  await finish(messageId, first);
  await finish(messageId, second);
  expect((await point(messageId))?.pictureId).toBe(second);
  expect([await isStored(first), await isStored(second)]).toEqual([false, true]);
});

test("keeps the pictures of the newest runs; an older receipt keeps its words", async () => {
  const { pictured, isStored, point } = await setup();
  const runs = [];
  for (let run = 0; run < MAX_PICTURED_RUNS + 2; run++) runs.push(await pictured());
  expect(await Promise.all(runs.map(({ pictureId }) => isStored(pictureId)))).toEqual(runs.map((_, index) => index >= 2));
  expect(await point(runs[0].messageId)).toEqual({ text: "It shows a form", status: "verified", steps: ['Look for "Name"'], pictureGone: true });
});

test("never goes into a copy, a fork, a share link or a remix", async () => {
  const { t, alice, bob, projectId, pictured } = await setup();
  const { pictureId } = await pictured();
  const checkpointId = await t.run((ctx) => createCheckpoint(ctx, { projectId, label: "First" }));
  await alice.mutation(api.projects.duplicate, { id: projectId });
  await alice.mutation(api.projects.forkFromCheckpoint, { checkpointId });
  const token = await alice.action(api.projects.createShareLink, { projectId, options: { mode: "snapshot", minutes: 0 } });
  await bob.mutation(api.projects.remixShared, { token });
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  // Only the reply and its own list hold it: not `files` or `checkpointFiles`, which ZIP, GitHub, hosting and the showcase read.
  expect(await holders(t, pictureId)).toEqual(["chatImages", "messages"]);
  expect(await t.run(async (ctx) => (await ctx.db.query("chatImages").collect()).map((image) => image.projectId))).toEqual([projectId]);
  expect(await t.run(async (ctx) => (await ctx.db.query("messages").collect()).map((message) => message.projectId))).toEqual([projectId]);
  expect(JSON.stringify(await t.query(api.projects.getShared, { token }))).not.toContain(pictureId);
});

test("goes when its chat is deleted", async () => {
  const { t, alice, projectId, conversationId, pictured, isStored } = await setup();
  const { pictureId } = await pictured();
  await alice.mutation(api.conversations.removeMany, { projectId, ids: [conversationId] });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await isStored(pictureId)).toBe(false);
  expect(await holders(t, pictureId)).toEqual([]);
});

test("goes when its project is deleted", async () => {
  const { t, projectId, pictured, isStored } = await setup();
  const { pictureId } = await pictured();
  await t.run(async (ctx) => {
    while (!(await deleteProjectBatch(ctx, projectId)));
  });
  expect(await isStored(pictureId)).toBe(false);
});

test("goes when the account is deleted", async () => {
  const { t, pictured, isStored } = await setup();
  const { pictureId } = await pictured();
  await t.mutation(internal.users.purgeUserData, { clerkUserId: "alice" });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await isStored(pictureId)).toBe(false);
});
