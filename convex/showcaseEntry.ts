import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/** A project's showcase entry with this status, if it has one. */
export const entryWithStatus = (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  status: Doc<"showcaseProjects">["status"]
) =>
  ctx.db
    .query("showcaseProjects")
    .withIndex("by_projectId_and_status", (q) =>
      q.eq("projectId", projectId).eq("status", status)
    )
    .first();

/** A project's live entry: an unlisted one is still published as far as its owner is concerned. */
export const liveEntry = async (ctx: QueryCtx, projectId: Id<"projects">) =>
  (await entryWithStatus(ctx, projectId, "published")) ??
  (await entryWithStatus(ctx, projectId, "unlisted"));

/** What a badge for the owner shows: nobody can read the comments of an entry that isn't public. */
export const unreadCount = (entry: Doc<"showcaseProjects">) =>
  entry.status === "published" ? entry.unreadComments?.count : undefined;

/** Call it when a comment is deleted: one the owner never saw no longer counts as unread. */
export const forgetUnread = async (ctx: MutationCtx, comment: Doc<"showcaseComments">) => {
  const entry = await ctx.db.get("showcaseProjects", comment.showcaseProjectId);
  const unread = entry?.unreadComments;
  if (!unread || comment.authorId === entry.ownerId || comment._creationTime < unread.since) return;
  await ctx.db.patch("showcaseProjects", entry._id, {
    unreadComments: unread.count > 1 ? { ...unread, count: unread.count - 1 } : undefined,
  });
};

/**
 * Call it after changing a project's files: the owner's "Published" then says
 * the project has changed since. Only the first change writes, so an open
 * showcase page doesn't re-run on every save.
 */
export const markEntryChanged = async (ctx: MutationCtx, projectId: Id<"projects">) => {
  const entry = await liveEntry(ctx, projectId);
  if (entry && entry.filesChangedAt === undefined) {
    await ctx.db.patch("showcaseProjects", entry._id, { filesChangedAt: Date.now() });
  }
};
