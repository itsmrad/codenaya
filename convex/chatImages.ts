import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { assertNotDeleted } from "./feedback";
import { appError } from "./errors";
import { getOwnedProject } from "./projects";
import { getUnclaimedStorage } from "./projectCascade";
import {
  MAX_CHAT_IMAGES,
  MAX_CHAT_IMAGE_BYTES,
  isChatImageType,
} from "../src/features/conversations/chat-images";

/**
 * Images attached in the chat composer. The browser uploads each one straight
 * to Convex storage, then registers it here against the project; a message can
 * only reference images its sender registered on that project.
 */

const requireOwnedProject = async (
  ctx: MutationCtx,
  projectId: Id<"projects">,
) => {
  const identity = await verifyAuth(ctx);
  return await getOwnedProject(ctx, projectId, identity.subject);
};

export const generateUploadUrl = mutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    await requireOwnedProject(ctx, args.projectId);
    return await ctx.storage.generateUploadUrl();
  },
});

/** For a picture on the prompt that creates a project: `createSeededProject` claims it. One never sent is pruned with other unused uploads. */
export const generateStartUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    await assertNotDeleted(ctx, identity.subject);
    return await ctx.storage.generateUploadUrl();
  },
});

const isAllowedImage = (file: { contentType?: string; size: number }) =>
  isChatImageType(file.contentType) && file.size <= MAX_CHAT_IMAGE_BYTES;

const NOT_ALLOWED = `Images must be PNG, JPEG, WebP or GIF, up to ${MAX_CHAT_IMAGE_BYTES / 1024 / 1024} MB`;

/** Claims uploads for a project that is being created, or throws. */
export const claimStartImages = async (
  ctx: MutationCtx,
  images: Id<"_storage">[],
  owner: { projectId: Id<"projects">; ownerId: string },
) => {
  if (images.length > MAX_CHAT_IMAGES) {
    throw appError("LIMIT_EXCEEDED", `At most ${MAX_CHAT_IMAGES} images per message`);
  }
  for (const storageId of images) {
    // Refuses a blob any row holds, so nobody can attach another user's picture.
    if (!isAllowedImage(await getUnclaimedStorage(ctx, storageId))) throw appError("INVALID_ARGUMENT", NOT_ALLOWED);
    await ctx.db.insert("chatImages", { storageId, ...owner });
  }
};

/**
 * Claims an uploaded blob for the caller. A blob that is not an allowed image
 * is deleted and the reason returned: throwing would roll the delete back.
 */
export const register = mutation({
  args: {
    projectId: v.id("projects"),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    const project = await requireOwnedProject(ctx, args.projectId);
    // Refuses a blob any row holds, so the delete below never destroys
    // another project's file or preview (#211).
    const file = await getUnclaimedStorage(ctx, args.storageId);

    if (!isAllowedImage(file)) {
      await ctx.storage.delete(args.storageId);
      return NOT_ALLOWED;
    }

    await ctx.db.insert("chatImages", {
      storageId: args.storageId,
      projectId: args.projectId,
      ownerId: project.ownerId,
    });
    return null;
  },
});

/** Throws unless every image was registered by `ownerId` on `projectId`. */
export const assertOwnedImages = async (
  ctx: MutationCtx,
  images: Id<"_storage">[],
  { projectId, ownerId }: { projectId: Id<"projects">; ownerId?: string },
) => {
  if (images.length > MAX_CHAT_IMAGES) {
    throw new Error(`At most ${MAX_CHAT_IMAGES} images per message`);
  }

  for (const storageId of images) {
    const image = await ctx.db
      .query("chatImages")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .unique();
    if (!image || image.projectId !== projectId || image.ownerId !== ownerId) {
      throw appError("NOT_FOUND", "Image not found");
    }
  }
};

/** Adds `imageUrls` to messages that carry images. */
export const withImageUrls = async (
  ctx: QueryCtx,
  messages: Doc<"messages">[],
): Promise<(Doc<"messages"> & { imageUrls?: string[] })[]> =>
  await Promise.all(
    messages.map(async (message) => {
      if (!message.images?.length) return message;
      const urls = await Promise.all(
        message.images.map((storageId) => ctx.storage.getUrl(storageId)),
      );
      return {
        ...message,
        imageUrls: urls.filter((url): url is string => url !== null),
      };
    }),
  );
