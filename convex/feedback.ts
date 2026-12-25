import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { requireAdmin } from "./admin";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getUnclaimedStorage } from "./projectCascade";
import { feedbackDetailsValidator } from "./schema";
import { MAX_CHAT_IMAGE_BYTES, isChatImageType } from "../src/features/conversations/chat-images";
import {
  MAX_REPORT_DETAIL_LENGTH,
  MAX_REPORT_MESSAGE_LENGTH,
  MAX_REPORT_REQUEST_ID_LENGTH,
} from "../src/features/feedback/report";

/**
 * Problem reports sent from the user menu. Created only through /api/feedback,
 * which rate-limits per user; read by the admin; deleted with the account.
 */

/** A deleted account's session can outlive the purge; it must not add rows. */
export const assertNotDeleted = async (ctx: MutationCtx, userId: string) => {
  const user = await ctx.db
    .query("users")
    .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", userId))
    .unique();
  if (user?.deletedAt) throw appError("FORBIDDEN", "This account was deleted");
};

export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    await assertNotDeleted(ctx, identity.subject);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Stores a report. A picture that is not an allowed image is deleted and the
 * reason returned: throwing would roll the delete back.
 */
export const create = mutation({
  args: {
    internalKey: v.string(),
    userId: v.string(),
    message: v.string(),
    details: feedbackDetailsValidator,
    pictureId: v.optional(v.string()),
    requestId: v.optional(v.string()),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { internalKey, userId, message, details, pictureId, requestId }) => {
    validateInternalKey(internalKey);
    await assertNotDeleted(ctx, userId);
    if (
      !message.trim() ||
      message.length > MAX_REPORT_MESSAGE_LENGTH ||
      Object.values(details).some((value) => value.length > MAX_REPORT_DETAIL_LENGTH) ||
      (requestId !== undefined && (requestId.length < 1 || requestId.length > MAX_REPORT_REQUEST_ID_LENGTH))
    ) {
      throw appError("INVALID_ARGUMENT", "The report is empty or too long");
    }

    // A retry after a lost reply: this form already saved a report.
    if (requestId) {
      const saved = await ctx.db
        .query("feedbackReports")
        .withIndex("by_userId_and_requestId", (q) => q.eq("userId", userId).eq("requestId", requestId))
        .first();
      if (saved) {
        if (pictureId !== undefined) {
          const spare = ctx.db.system.normalizeId("_storage", pictureId);
          if (spare && spare !== saved.pictureId) {
            try {
              await getUnclaimedStorage(ctx, spare);
              await ctx.storage.delete(spare);
            } catch (error) {
              // Claimed or missing: leave it. Same error for both (#211).
              if (!(error instanceof ConvexError) || error.data.code !== "NOT_FOUND") throw error;
            }
          }
        }
        return null;
      }
    }

    let picture: Id<"_storage"> | undefined;
    if (pictureId !== undefined) {
      const id = ctx.db.system.normalizeId("_storage", pictureId);
      if (!id) throw appError("NOT_FOUND", "Upload not found");
      // A retry after a lost reply: this report is already saved.
      const saved = await ctx.db
        .query("feedbackReports")
        .withIndex("by_pictureId", (q) => q.eq("pictureId", id))
        .first();
      if (saved?.userId === userId && saved.message === message) return null;
      // Refuses a blob another row holds, so the delete below is safe (#211).
      const file = await getUnclaimedStorage(ctx, id);
      if (!isChatImageType(file.contentType) || file.size > MAX_CHAT_IMAGE_BYTES) {
        await ctx.storage.delete(id);
        return `Pictures must be PNG, JPEG, WebP or GIF, up to ${MAX_CHAT_IMAGE_BYTES / 1024 / 1024} MB`;
      }
      picture = id;
    }

    await ctx.db.insert("feedbackReports", {
      userId,
      message,
      details,
      pictureId: picture,
      ...(requestId ? { requestId } : {}),
    });
    return null;
  },
});

/** Every report, newest first. */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      _id: v.id("feedbackReports"),
      _creationTime: v.number(),
      userId: v.string(),
      email: v.optional(v.string()),
      message: v.string(),
      details: feedbackDetailsValidator,
      pictureUrl: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db.query("feedbackReports").order("desc").paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async ({ pictureId, ...report }) => {
        const user = await ctx.db
          .query("users")
          .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", report.userId))
          .unique();
        return {
          ...report,
          email: user?.email,
          pictureUrl: pictureId ? await ctx.storage.getUrl(pictureId) : null,
        };
      }),
    );
    return { ...result, page };
  },
});
