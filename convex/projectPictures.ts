import { v } from "convex/values";

import { isChatImageType, MAX_CHAT_IMAGE_BYTES } from "../src/features/conversations/chat-images";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { validateInternalKey } from "./internalKey";
import { getUnclaimedStorage, releaseStorageIfUnreferenced } from "./projectCascade";
import { getOwnedProject } from "./projects";

/**
 * Pictures of a project's own app, one per project and `key`: a new one replaces the old, so
 * their storage doesn't grow. Only the project's owner is given their addresses.
 */

/** The app's first page, on the project's dashboard card. */
export const COVER_KEY = "cover";

export const pictureRow = (ctx: QueryCtx, projectId: Id<"projects">, key: string) =>
  ctx.db
    .query("projectPictures")
    .withIndex("by_projectId_and_key", (q) => q.eq("projectId", projectId).eq("key", key))
    .unique();

/** The project's cover as a checkpoint keeps it. */
export async function currentCover(ctx: QueryCtx, projectId: Id<"projects">) {
  const cover = await pictureRow(ctx, projectId, COVER_KEY);
  return cover ? { storageId: cover.storageId, takenAt: cover.takenAt } : undefined;
}

/**
 * Goes back to the cover of a restored checkpoint. Without one the project has none until the
 * next check: the picture it has now shows the version that was just undone.
 */
export async function restoreCover(ctx: MutationCtx, projectId: Id<"projects">, cover: Doc<"checkpoints">["picture"]) {
  if (cover) await setProjectPicture(ctx, { projectId, key: COVER_KEY, ...cover });
  else await dropProjectPicture(ctx, projectId, COVER_KEY);
}

export async function dropProjectPicture(ctx: MutationCtx, projectId: Id<"projects">, key: string) {
  const now = await pictureRow(ctx, projectId, key);
  if (!now) return;
  await ctx.db.delete("projectPictures", now._id);
  await releaseStorageIfUnreferenced(ctx, now.storageId);
}

/** Saves the picture, and deletes the one it replaces unless something else still shows it. */
export async function setProjectPicture(
  ctx: MutationCtx,
  { projectId, key, storageId, takenAt = Date.now() }: { projectId: Id<"projects">; key: string; storageId: Id<"_storage">; takenAt?: number },
) {
  const project = await ctx.db.get("projects", projectId);
  if (!project || project.deletingAt !== undefined) return false;
  const old = await pictureRow(ctx, projectId, key);
  const picture = { projectId, ownerId: project.ownerId, key, storageId, takenAt };
  if (old) await ctx.db.replace("projectPictures", old._id, picture);
  else await ctx.db.insert("projectPictures", picture);
  if (old) await releaseStorageIfUnreferenced(ctx, old.storageId);
  return true;
}

/** The addresses of an owner's covers by project, in one read however many there are. */
export async function coverUrls(ctx: QueryCtx, ownerId: string, limit: number) {
  const covers = await ctx.db
    .query("projectPictures")
    .withIndex("by_ownerId_and_key", (q) => q.eq("ownerId", ownerId).eq("key", COVER_KEY))
    .order("desc")
    .take(limit);
  return new Map(await Promise.all(
    covers.map(async ({ projectId, storageId }) => [projectId, (await ctx.storage.getUrl(storageId)) ?? undefined] as const),
  ));
}

/** The address of the project's cover, for its owner. Null when it has none. */
export const cover = query({
  args: { projectId: v.id("projects") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    const picture = await pictureRow(ctx, projectId, COVER_KEY);
    return picture && (await ctx.storage.getUrl(picture.storageId));
  },
});

/** A picture the agent's check took of the app's first page. False when it can't be used; the caller then releases it. */
export const saveCover = mutation({
  args: { internalKey: v.string(), projectId: v.id("projects"), storageId: v.id("_storage") },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, projectId, storageId }) => {
    validateInternalKey(internalKey);
    const file = await getUnclaimedStorage(ctx, storageId);
    if (!isChatImageType(file.contentType) || file.size > MAX_CHAT_IMAGE_BYTES) return false;
    return await setProjectPicture(ctx, { projectId, key: COVER_KEY, storageId });
  },
});
