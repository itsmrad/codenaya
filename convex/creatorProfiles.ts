import { v } from "convex/values";

import { mutation, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { assertNotDeleted } from "./feedback";
import { handleError, normalizeHandle } from "../src/features/showcase/handle";

/**
 * Public creator profiles (/u/<handle>). A row exists only once its person
 * chose a handle; without one, nothing links their entries together. The page
 * itself is `showcase.getProfile`.
 */

export const profileOf = (ctx: QueryCtx, userId: string) =>
  ctx.db
    .query("creatorProfiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();

export const profileWithHandle = (ctx: QueryCtx, handle: string) =>
  ctx.db
    .query("creatorProfiles")
    .withIndex("by_handle", (q) => q.eq("handle", handle))
    .unique();

/** The signed-in person's own handle, or null. */
export const mine = query({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    return (await profileOf(ctx, identity.subject))?.handle ?? null;
  },
});

/** Creates the caller's profile, or changes its handle. The old address stops working and is free again. */
export const setHandle = mutation({
  args: { handle: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await assertNotDeleted(ctx, identity.subject);

    const handle = normalizeHandle(args.handle);
    const error = handleError(handle);
    if (error) throw appError("INVALID_ARGUMENT", error);
    const holder = await profileWithHandle(ctx, handle);
    if (holder && holder.userId !== identity.subject) {
      throw appError("CONFLICT", "This handle is taken. Choose another one.");
    }

    const own = await profileOf(ctx, identity.subject);
    if (own) await ctx.db.patch("creatorProfiles", own._id, { handle });
    else await ctx.db.insert("creatorProfiles", { userId: identity.subject, handle });
    return handle;
  },
});

/** Takes the caller's profile down. Their showcase entries stay. */
export const remove = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    const own = await profileOf(ctx, identity.subject);
    if (own) await ctx.db.delete("creatorProfiles", own._id);
    return null;
  },
});
