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
