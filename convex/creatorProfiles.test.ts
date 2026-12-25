// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const EMAIL = "alice.liddell@example.com";

const setup = () => {
  const t = convexTest(schema, modules);
  const as = (subject: string) => t.withIdentity({ subject, name: subject, email: EMAIL });
  const publish = (ownerId: string, title: string, more: Partial<Doc<"showcaseProjects">> = {}) =>
    t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: title, ownerId, updatedAt: 1 });
      const user = await ctx.db.query("users").withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", ownerId)).unique();
      if (!user) await ctx.db.insert("users", { clerkUserId: ownerId, name: more.ownerName ?? "Alice", updatedAt: 1 });
      const id = await ctx.db.insert("showcaseProjects", {
        projectId, ownerId, ownerName: "Alice", title, description: "", techStack: [], designStyle: [], category: "tool",
        upvotes: 1, downvotes: 0, viewCount: 2, importCount: 3, status: "published", publishedAt: 1, updatedAt: 1, ...more,
      });
      return { id, projectId };
    });
  return { t, as, alice: as("user_alice"), bob: as("user_bob"), publish };
};

describe("a handle", () => {
  test("belongs to one person, however it is typed", async () => {
    const { t, alice, bob } = setup();
    expect(await alice.query(api.creatorProfiles.mine)).toBeNull();
    expect(await alice.mutation(api.creatorProfiles.setHandle, { handle: " Alice-Bakes " })).toBe("alice-bakes");
    await expect(bob.mutation(api.creatorProfiles.setHandle, { handle: "ALICE-bakes" })).rejects.toThrow("taken");
    // Saving one's own again is no conflict.
    await alice.mutation(api.creatorProfiles.setHandle, { handle: "alice-bakes" });
    await alice.mutation(api.creatorProfiles.setHandle, { handle: "alice" });
    expect(await t.run((ctx) => ctx.db.query("creatorProfiles").collect())).toHaveLength(1);
    // The old one is free again.
    await bob.mutation(api.creatorProfiles.setHandle, { handle: "alice-bakes" });
    expect(await bob.query(api.creatorProfiles.mine)).toBe("alice-bakes");
  });

  test.each(["ab", "a".repeat(31), "-alice", "alice-", "al--ice", "al ice", "alice.l", EMAIL, "ålice", "a/b", ""])(
    "refuses %j", async (handle) => {
      await expect(setup().alice.mutation(api.creatorProfiles.setHandle, { handle })).rejects.toThrow("Use ");
    },
  );

  test.each(["admin", "Settings", "support", "showcase", "codenaya", "codenaya-team"])("%s is reserved", async (handle) => {
    await expect(setup().alice.mutation(api.creatorProfiles.setHandle, { handle })).rejects.toThrow("reserved");
  });

  test("needs an account", async () => {
    const { t, alice } = setup();
    await expect(t.mutation(api.creatorProfiles.setHandle, { handle: "alice" })).rejects.toThrow("Unauthorized");
    await expect(t.mutation(api.creatorProfiles.remove)).rejects.toThrow("Unauthorized");
    await expect(t.query(api.creatorProfiles.mine)).rejects.toThrow("Unauthorized");
    await t.mutation(internal.users.markDeleted, { clerkUserId: "user_alice" });
    await expect(alice.mutation(api.creatorProfiles.setHandle, { handle: "alice" })).rejects.toThrow("deleted");
  });
});

describe("an author's public name", () => {
  const MAILBOX = "alice.liddell";
  const account = { clerkUserId: "user_alice", email: EMAIL, updatedAt: 1 };

  test.each([
    { case: "no account row", stored: "Alice", row: null, shown: null },
    { case: "an account without a name", stored: "Alice", row: account, shown: null },
    { case: "a name like the address", stored: "Alice.Liddell", row: { ...account, name: "Alice" }, shown: null },
    { case: "a name that is an address", stored: EMAIL, row: { ...account, name: EMAIL }, shown: null },
    { case: "a name like the address that is the account's", stored: MAILBOX, row: { ...account, name: MAILBOX }, shown: MAILBOX },
    { case: "a normal name", stored: "Alice", row: { ...account, name: "Alice Pleasance" }, shown: "Alice" },
  ])("$case", async ({ stored, row, shown }) => {
    const { t, alice, publish } = setup();
    const now = Date.now();
    const { id } = await publish("user_alice", "Shop", { ownerName: stored, featured: true });
    const previewImageId = await t.run((ctx) => ctx.storage.store(new Blob(["png"])));
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { previewImageId });
      const old = await ctx.db.query("users").first();
      await ctx.db.delete(old!._id);
      if (row) await ctx.db.insert("users", row);
      await ctx.db.insert("showcaseEvents", { showcaseProjectId: id, kind: "upvote", createdAt: now, userId: "voter" });
    });

    const everywhere = async () => {
      const paginationOpts = { numItems: 5, cursor: null };
      const results = await Promise.all([
        ...(["newest", "upvotes", "imports", "week", "picks"] as const).map((sortBy) =>
          t.query(api.showcase.list, { sortBy, now, paginationOpts })),
        t.query(api.showcase.search, { query: "Shop", paginationOpts }),
        t.query(api.showcase.getById, { id }),
        t.query(api.showcase.getTrending, {}),
        t.query(api.showcase.getFeatured, {}),
      ]);
      const creators = await t.query(api.showcase.getTopCreators, { now });
      const profile = await t.query(api.showcase.getProfile, { handle: "wonder" });
      const seen = JSON.stringify([results, creators, profile]);
      expect(seen).not.toContain(EMAIL);
      expect(seen).not.toContain("Pleasance");
      if (!shown) expect(seen.toLowerCase()).not.toContain(MAILBOX);
      const names = [...seen.matchAll(/"ownerName":"([^"]*)"/g)].map(([, name]) => name);
      expect(names).toHaveLength(profile ? 10 : 9);
      return [...new Set([...names, ...creators.map(({ name }) => name), ...(profile ? [profile.name] : [])])];
    };
    expect(await everywhere()).toEqual([shown ?? "Anonymous"]);
    await alice.mutation(api.creatorProfiles.setHandle, { handle: "wonder" });
    expect(await everywhere()).toEqual([shown ?? "wonder"]);
  });
});

describe("a public profile", () => {
  test("exists only once its person chose a handle, and only with something published", async () => {
    const { t, alice, publish } = setup();
    const { id } = await publish("user_alice", "Shop");
    expect((await t.query(api.showcase.getById, { id }))?.ownerHandle).toBeNull();
    expect((await t.query(api.showcase.getSitemap)).handles).toEqual([]);

    await alice.mutation(api.creatorProfiles.setHandle, { handle: "alice" });
    expect((await t.query(api.showcase.getById, { id }))?.ownerHandle).toBe("alice");
    expect(await t.query(api.showcase.getProfile, { handle: "Alice" })).toMatchObject({ handle: "alice", name: "Alice" });
    expect(await t.query(api.showcase.getSitemap)).toEqual({ entries: [{ id, publishedAt: 1 }], handles: ["alice"] });

    await t.run((ctx) => ctx.db.patch(id, { status: "removed" }));
    expect(await t.query(api.showcase.getProfile, { handle: "alice" })).toBeNull();
    expect(await t.query(api.showcase.getSitemap)).toEqual({ entries: [], handles: [] });
    expect(await t.query(api.showcase.getProfile, { handle: "nobody" })).toBeNull();

    await t.run((ctx) => ctx.db.patch(id, { status: "published" }));
    await alice.mutation(api.creatorProfiles.remove);
    expect(await t.query(api.showcase.getProfile, { handle: "alice" })).toBeNull();
    expect((await t.query(api.showcase.getById, { id }))?.ownerHandle).toBeNull();
  });

  test("says nothing but what the showcase shows", async () => {
    const { t, alice, publish } = setup();
    await t.run((ctx) => ctx.db.insert("users", {
      clerkUserId: "user_alice", email: EMAIL, name: "Alice Pleasance Liddell", imageUrl: "https://img.test/private", updatedAt: 1,
    }));
    const live = await publish("user_alice", "Newest", { publishedAt: 5, ownerAvatarUrl: "https://img.test/shown" });
    const older = await publish("user_alice", "Older", { publishedAt: 4 });
    const hidden = [
      await publish("user_alice", "Taken down", { status: "removed", publishedAt: 9 }),
      await publish("user_alice", "Not listed", { status: "unlisted", publishedAt: 8 }),
      await publish("user_bob", "Of Bob", { ownerName: "Bob" }),
    ];
    await alice.mutation(api.creatorProfiles.setHandle, { handle: "alice" });

    const profile = await t.query(api.showcase.getProfile, { handle: "alice" });
    expect(Object.keys(profile!).sort()).toEqual(["avatarUrl", "entries", "handle", "name"]);
    expect(profile).toMatchObject({ name: "Alice", avatarUrl: "https://img.test/shown" });
    expect(profile!.entries.map(({ title }) => title)).toEqual(["Newest", "Older"]);
    const seen = JSON.stringify(profile);
    for (const secret of [
      EMAIL, "alice.liddell", "user_alice", "Pleasance", "private", live.projectId, older.projectId,
      ...hidden.flatMap(({ id, projectId }) => [id, projectId]),
    ]) {
      expect(seen).not.toContain(secret);
    }
  });

  test("shows the handle in place of a name that is an email address", async () => {
    const { t, alice, publish } = setup();
    await publish("user_alice", "Shop", { ownerName: EMAIL });
    await alice.mutation(api.creatorProfiles.setHandle, { handle: "alice" });
    expect((await t.query(api.showcase.getProfile, { handle: "alice" }))?.name).toBe("alice");
  });

  test("outlives a profile change in Clerk, and goes at once with the account", async () => {
    const { t, alice, bob, publish } = setup();
    await publish("user_alice", "Shop");
    await alice.mutation(api.creatorProfiles.setHandle, { handle: "alice" });
    await bob.mutation(api.creatorProfiles.setHandle, { handle: "bob" });
    await t.mutation(internal.users.upsertFromClerk, { clerkUserId: "user_alice", name: "Alice", updatedAt: 5 });
    expect(await t.query(api.showcase.getProfile, { handle: "alice" })).not.toBeNull();

    await t.mutation(internal.users.markDeleted, { clerkUserId: "user_alice" });
    expect(await t.query(api.showcase.getProfile, { handle: "alice" })).toBeNull();
    expect((await t.run((ctx) => ctx.db.query("creatorProfiles").collect())).map(({ handle }) => handle)).toEqual(["bob"]);
  });
});
