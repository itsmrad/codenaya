import { v } from "convex/values";

import { mutation } from "./_generated/server";
import { validateInternalKey } from "./internalKey";

/** The form in which `proWaitlist` stores and looks up an address. */
export const normalizeWaitlistEmail = (email: string) => email.trim().toLowerCase();

/**
 * Adds an email to the Pro launch waitlist (#250), once per address. Called
 * by /api/waitlist, which validates and rate-limits the request; a signed-in
 * caller's Clerk id is attached to the row if the email is their own verified one.
 */
export const join = mutation({
  args: {
    internalKey: v.string(),
    email: v.string(),
    userId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const email = normalizeWaitlistEmail(args.email);

    const { userId } = args;
    const user = userId
      ? await ctx.db
          .query("users")
          .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", userId))
          .unique()
      : null;
    const ownerId =
      user?.emailVerified && user.email && normalizeWaitlistEmail(user.email) === email
        ? user.clerkUserId
        : undefined;

    const existing = await ctx.db
      .query("proWaitlist")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();
    if (existing) {
      // Keep the first sign-up; only learn the account if we didn't know it.
      if (ownerId && !existing.userId) {
        await ctx.db.patch("proWaitlist", existing._id, { userId: ownerId });
      }
      return null;
    }

    await ctx.db.insert("proWaitlist", {
      email,
      ...(ownerId ? { userId: ownerId } : {}),
      createdAt: Date.now(),
    });
    return null;
  },
});
