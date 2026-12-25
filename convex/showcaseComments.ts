import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { isAdminIdentity, requireAdmin, writeAudit } from "./admin";
import { verifyAuth } from "./auth";
import { publicAuthors } from "./creatorProfiles";
import { appError } from "./errors";
import { assertNotDeleted } from "./feedback";
import { validateInternalKey } from "./internalKey";
import { forgetUnread } from "./showcaseEntry";
import { MAX_COMMENT_LENGTH } from "../src/features/showcase/comment";

/**
 * Comments on published showcase entries, as plain text. Written only through
 * /api/showcase/comments, which rate-limits per user. They go with their entry
 * and with their author's account.
 */

const publishedEntry = async (ctx: QueryCtx, id: Id<"showcaseProjects">) => {
  const entry = await ctx.db.get("showcaseProjects", id);
  return entry?.status === "published" ? entry : null;
};

const accountOf = (ctx: QueryCtx, { authorId }: Doc<"showcaseComments">) =>
  ctx.db
    .query("users")
    .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", authorId))
    .unique();

/** An entry's comments, newest first. Never says who the author is beyond the public name, handle and picture. */
export const list = query({
  args: { showcaseProjectId: v.id("showcaseProjects"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      _id: v.id("showcaseComments"),
      _creationTime: v.number(),
      body: v.string(),
      authorName: v.string(),
      authorHandle: v.union(v.string(), v.null()),
      authorAvatarUrl: v.union(v.string(), v.null()),
      byOwner: v.boolean(),
      isMine: v.boolean(),
      canDelete: v.boolean(),
    }),
  ),
  handler: async (ctx, { showcaseProjectId, paginationOpts }) => {
    const entry = await publishedEntry(ctx, showcaseProjectId);
    if (!entry) return { page: [], isDone: true, continueCursor: "" };
    const identity = await ctx.auth.getUserIdentity();
    const moderates = identity?.subject === entry.ownerId || isAdminIdentity(identity);

    const result = await ctx.db
      .query("showcaseComments")
      .withIndex("by_showcaseProjectId", (q) => q.eq("showcaseProjectId", showcaseProjectId))
      .order("desc")
      .paginate(paginationOpts);
    const authorOf = publicAuthors(ctx);
    const page = await Promise.all(
      result.page.map(async (comment) => {
        const account = await accountOf(ctx, comment);
        // The purge of a deleted account may still be on its way here.
        if (account?.deletedAt) return [];
        const { name: authorName, handle: authorHandle } = await authorOf(comment.authorId, account?.name ?? "");
        const isMine = identity?.subject === comment.authorId;
        return [{
          _id: comment._id,
          _creationTime: comment._creationTime,
          body: comment.body,
          authorName,
          authorHandle,
          authorAvatarUrl: account?.imageUrl ?? null,
          byOwner: comment.authorId === entry.ownerId,
          isMine,
          canDelete: isMine || moderates,
        }];
      }),
    );
    return { ...result, page: page.flat() };
  },
});

export const create = mutation({
  args: { internalKey: v.string(), userId: v.string(), showcaseProjectId: v.string(), body: v.string() },
  returns: v.null(),
  handler: async (ctx, { internalKey, userId, ...args }) => {
    validateInternalKey(internalKey);
    await assertNotDeleted(ctx, userId);
    const body = args.body.trim();
    if (!body || body.length > MAX_COMMENT_LENGTH) {
      throw appError("INVALID_ARGUMENT", `A comment has 1 to ${MAX_COMMENT_LENGTH} characters`);
    }
    const showcaseProjectId = ctx.db.normalizeId("showcaseProjects", args.showcaseProjectId);
    const entry = showcaseProjectId && (await publishedEntry(ctx, showcaseProjectId));
    if (!entry) throw appError("NOT_FOUND", "This project is no longer in the showcase");
    const id = await ctx.db.insert("showcaseComments", { showcaseProjectId, authorId: userId, body });
    if (userId !== entry.ownerId) {
      const unread = entry.unreadComments ?? { count: 0, since: (await ctx.db.get("showcaseComments", id))!._creationTime };
      await ctx.db.patch("showcaseProjects", entry._id, { unreadComments: { ...unread, count: unread.count + 1 } });
    }
    return null;
  },
});

/** The owner has the comments in front of them. Does nothing for anybody else. */
export const markRead = mutation({
  args: { showcaseProjectId: v.id("showcaseProjects") },
  returns: v.null(),
  handler: async (ctx, { showcaseProjectId }) => {
    const identity = await verifyAuth(ctx);
    const entry = await publishedEntry(ctx, showcaseProjectId);
    if (entry?.unreadComments && entry.ownerId === identity.subject) {
      await ctx.db.patch("showcaseProjects", entry._id, { unreadComments: undefined });
    }
    return null;
  },
});

/** For the comment's author, the entry's owner and admins. */
export const remove = mutation({
  args: { id: v.id("showcaseComments") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const identity = await verifyAuth(ctx);
    const comment = await ctx.db.get("showcaseComments", id);
    if (!comment) return null;
    const entry = await ctx.db.get("showcaseProjects", comment.showcaseProjectId);
    if (comment.authorId !== identity.subject && entry?.ownerId !== identity.subject) {
      const admin = await requireAdmin(ctx);
      await writeAudit(ctx, admin, "showcaseComments.remove", `Deleted a comment on "${entry?.title ?? "a removed entry"}"`);
    }
    await forgetUnread(ctx, comment);
    await ctx.db.delete("showcaseComments", id);
    return null;
  },
});

/** The project behind an entry, for its owner only; null for everyone else. */
export const ownProject = query({
  args: { showcaseProjectId: v.id("showcaseProjects") },
  returns: v.union(v.id("projects"), v.null()),
  handler: async (ctx, { showcaseProjectId }) => {
    const identity = await ctx.auth.getUserIdentity();
    const entry = await publishedEntry(ctx, showcaseProjectId);
    return identity && entry?.ownerId === identity.subject ? entry.projectId : null;
  },
});
