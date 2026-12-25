// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MAX_COMMENT_LENGTH } from "../src/features/showcase/comment";
import { api, internal } from "./_generated/api";
import { deleteShowcaseBatch } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const KEY = "test-internal-key";
const [OWNER, AUTHOR, OTHER] = ["user_owner", "user_author", "user_other"];
const ADMIN = { subject: "user_admin", email: "admin@example.com", emailVerified: true };
const paginationOpts = { numItems: 20, cursor: null };

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", KEY);
  vi.stubEnv("ADMIN_EMAIL", ADMIN.email);
  vi.stubEnv("ADMIN_USER_ID", "");
});
afterEach(() => vi.unstubAllEnvs());

const setup = async () => {
  const t = convexTest(schema, modules);
  const { projectId, entryId } = await t.run(async (ctx) => {
    await ctx.db.insert("users", { clerkUserId: OWNER, name: "Olive", updatedAt: 1 });
    await ctx.db.insert("users", { clerkUserId: AUTHOR, name: "author@example.com", email: "author@example.com", updatedAt: 1 });
    const projectId = await ctx.db.insert("projects", { name: "Shop", ownerId: OWNER, updatedAt: 1 });
    const entryId = await ctx.db.insert("showcaseProjects", {
      projectId, ownerId: OWNER, ownerName: "Olive", title: "Shop", description: "", techStack: [], designStyle: [],
      category: "tool", upvotes: 0, downvotes: 0, viewCount: 0, importCount: 0, status: "published", publishedAt: 1, updatedAt: 1,
    });
    return { projectId, entryId };
  });
  const comment = async (body = "Nice", userId = AUTHOR) => {
    await t.mutation(api.showcaseComments.create, { internalKey: KEY, userId, showcaseProjectId: entryId, body });
    return (await t.run((ctx) => ctx.db.query("showcaseComments").order("desc").first()))!._id;
  };
  const list = (as: Pick<typeof t, "query"> = t) =>
    as.query(api.showcaseComments.list, { showcaseProjectId: entryId, paginationOpts });
  const rows = () => t.run((ctx) => ctx.db.query("showcaseComments").collect());
  return { t, projectId, entryId, comment, list, rows };
};

test("a comment shows no ids or address of its author", async () => {
  const { comment, list } = await setup();
  await comment("  <b>Nice</b>  ");
  const { page } = await list();
  expect(page).toEqual([{
    _id: expect.any(String), _creationTime: expect.any(Number), body: "<b>Nice</b>",
    authorName: "Anonymous", authorHandle: null, authorAvatarUrl: null, byOwner: false, isMine: false, canDelete: false,
  }]);
  expect(JSON.stringify(page)).not.toMatch(/user_|@/);
});

test("an author goes by their own name, else by their handle", async () => {
  const { t, comment, list } = await setup();
  await comment();
  await comment("Mine", OWNER);
  await comment("Hi", OTHER);
  await t.run(async (ctx) => {
    await ctx.db.insert("creatorProfiles", { userId: AUTHOR, handle: "baker" });
    await ctx.db.insert("creatorProfiles", { userId: OWNER, handle: "olive-shop" });
  });
  const { page } = await list();
  expect(page.map(({ authorName, authorHandle }) => [authorName, authorHandle])).toEqual([
    ["Anonymous", null], ["Olive", "olive-shop"], ["baker", "baker"],
  ]);
  expect(JSON.stringify(page)).not.toMatch(/user_|@/);
});

test("refuses a wrong key, empty and too long text, and an entry that isn't published", async () => {
  const { t, entryId, comment, list, rows } = await setup();
  await expect(t.mutation(api.showcaseComments.create, { internalKey: "wrong", userId: AUTHOR, showcaseProjectId: entryId, body: "x" })).rejects.toThrow();
  await expect(comment(" \n ")).rejects.toThrow();
  await expect(comment("x".repeat(MAX_COMMENT_LENGTH + 1))).rejects.toThrow();
  expect(await rows()).toEqual([]);
  await comment();
  await t.run((ctx) => ctx.db.patch("showcaseProjects", entryId, { status: "unlisted" }));
  await expect(comment()).rejects.toThrow("no longer in the showcase");
  expect((await list()).page).toEqual([]);
});

test("the author, the entry's owner and admins delete a comment, nobody else", async () => {
  const { t, comment, list, rows } = await setup();
  const id = await comment();
  await expect(t.mutation(api.showcaseComments.remove, { id })).rejects.toThrow();
  await expect(t.withIdentity({ subject: OTHER }).mutation(api.showcaseComments.remove, { id })).rejects.toThrow();
  expect(await rows()).toHaveLength(1);
  for (const [identity, canDelete] of [[{ subject: OTHER }, false], [{ subject: AUTHOR }, true], [{ subject: OWNER }, true], [ADMIN, true]] as const) {
    expect((await list(t.withIdentity(identity))).page[0].canDelete).toBe(canDelete);
  }
  for (const identity of [{ subject: AUTHOR }, { subject: OWNER }, ADMIN]) {
    await t.withIdentity(identity).mutation(api.showcaseComments.remove, { id: await comment() });
    expect(await rows()).toHaveLength(1);
  }
  // Only the admin's is in the audit log.
  expect(await t.run((ctx) => ctx.db.query("adminAuditLog").collect())).toHaveLength(1);
});

test("counts what the owner hasn't seen, for the owner only", async () => {
  const { t, projectId, entryId, comment } = await setup();
  const owner = t.withIdentity({ subject: OWNER });
  const unread = async () => {
    const card = (await owner.query(api.projects.get, {}))[0].unreadComments;
    expect((await owner.query(api.showcase.getOwnEntry, { projectId }))?.unreadComments).toBe(card ?? 0);
    return card;
  };
  const markRead = (subject: string) =>
    t.withIdentity({ subject }).mutation(api.showcaseComments.markRead, { showcaseProjectId: entryId });

  const seen = await comment();
  await comment("Mine", OWNER);
  expect(await unread()).toBe(1);
  expect(await t.query(api.showcase.getById, { id: entryId })).not.toHaveProperty("unreadComments");
  await markRead(OTHER);
  expect(await unread()).toBe(1);
  await markRead(OWNER);
  expect(await unread()).toBeUndefined();

  // A deleted comment only takes away what it added.
  await new Promise((done) => setTimeout(done, 5));
  const unseen = await comment();
  await comment("Hi", OTHER);
  await owner.mutation(api.showcaseComments.remove, { id: seen });
  expect(await unread()).toBe(2);
  await owner.mutation(api.showcaseComments.remove, { id: unseen });
  expect(await unread()).toBe(1);

  await t.run((ctx) => ctx.db.patch("showcaseProjects", entryId, { status: "unlisted" }));
  expect(await unread()).toBeUndefined();
});

test("only the owner learns the project to send a comment to", async () => {
  const { t, projectId, entryId } = await setup();
  const ask = (as: Pick<typeof t, "query">) => as.query(api.showcaseComments.ownProject, { showcaseProjectId: entryId });
  expect(await ask(t)).toBeNull();
  expect(await ask(t.withIdentity({ subject: OTHER }))).toBeNull();
  expect(await ask(t.withIdentity(ADMIN))).toBeNull();
  expect(await ask(t.withIdentity({ subject: OWNER }))).toBe(projectId);
});

test("comments go with their entry", async () => {
  const { t, entryId, comment, rows } = await setup();
  await comment();
  await comment("Mine", OWNER);
  await t.run(async (ctx) => {
    const entry = (await ctx.db.get("showcaseProjects", entryId))!;
    while (!(await deleteShowcaseBatch(ctx, entry)));
  });
  expect(await rows()).toEqual([]);
});

test("comments go with their author's account", async () => {
  const { t, comment, list, rows } = await setup();
  await comment();
  await comment("Mine", OWNER);
  // Hidden from the moment the account is marked, before the purge gets there.
  await t.run(async (ctx) => {
    const user = await ctx.db.query("users").withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", AUTHOR)).unique();
    await ctx.db.patch("users", user!._id, { deletedAt: 1 });
  });
  expect((await list()).page.map(({ body }) => body)).toEqual(["Mine"]);
  await expect(comment()).rejects.toThrow();
  vi.useFakeTimers();
  try {
    await t.mutation(internal.users.purgeUserData, { clerkUserId: AUTHOR });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  } finally {
    vi.useRealTimers();
  }
  expect((await rows()).map(({ authorId }) => authorId)).toEqual([OWNER]);
  expect(await t.run((ctx) => ctx.db.query("showcaseProjects").first())).not.toHaveProperty("unreadComments");
});
