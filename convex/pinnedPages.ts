import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getUnclaimedStorage, releaseStorageIfUnreferenced } from "./projectCascade";
import { getOwnedProject } from "./projects";
import { MAX_CHAT_IMAGE_BYTES } from "../src/features/conversations/chat-images";
import { MAX_PINNED_PAGES, MAX_PIN_NOTE_LENGTH, cleanPinPath } from "../src/features/pinned-pages/pinned-pages";

/**
 * Pages of an app the user wants to stay as they are (#349), each with a picture
 * of how it looks. Pictures are taken by a job (`take-pin-picture`), started
 * through /api/pinned-pages, which rate-limits. Only the owner ever gets one.
 */

const pinsOf = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db.query("pinnedPages").withIndex("by_projectId_and_path", (q) => q.eq("projectId", projectId)).take(MAX_PINNED_PAGES);

export const list = query({
  args: { projectId: v.id("projects") },
  returns: v.array(v.object({
    _id: v.id("pinnedPages"),
    path: v.string(),
    state: v.union(v.literal("taking"), v.literal("ready"), v.literal("failed")),
    note: v.optional(v.string()),
    takenAt: v.optional(v.number()),
    pictureUrl: v.union(v.string(), v.null()),
  })),
  handler: async (ctx, { projectId }) => {
    const { subject } = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, subject);
    return await Promise.all((await pinsOf(ctx, projectId)).map(async ({ _id, path, state, note, takenAt, pictureId }) => ({
      _id, path, state, note, takenAt,
      pictureUrl: pictureId ? await ctx.storage.getUrl(pictureId) : null,
    })));
  },
});

/** Removes a pin and its picture. A job that is taking one stops when it sees the pin gone. */
export const remove = mutation({
  args: { pinId: v.id("pinnedPages") },
  returns: v.null(),
  handler: async (ctx, { pinId }) => {
    const { subject } = await verifyAuth(ctx);
    const pin = await ctx.db.get("pinnedPages", pinId);
    if (!pin) return null;
    await getOwnedProject(ctx, pin.projectId, subject);
    await ctx.db.delete("pinnedPages", pinId);
    if (pin.pictureId) await releaseStorageIfUnreferenced(ctx, pin.pictureId);
    return null;
  },
});

/** Pins a page, or asks for a new picture of a pinned one. Null when its picture is being taken already. */
export const start = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), projectId: v.id("projects"), path: v.string() },
  returns: v.union(v.id("pinnedPages"), v.null()),
  handler: async (ctx, { internalKey, ownerId, projectId, path: input }) => {
    validateInternalKey(internalKey);
    await getOwnedProject(ctx, projectId, ownerId);
    const path = cleanPinPath(input);
    if (!path) throw appError("INVALID_ARGUMENT", "Not a page of the app");
    const pins = await pinsOf(ctx, projectId);
    const pin = pins.find((row) => row.path === path);
    if (pin?.state === "taking") return null;
    if (pin) {
      await ctx.db.patch("pinnedPages", pin._id, { state: "taking", note: undefined });
      return pin._id;
    }
    if (pins.length >= MAX_PINNED_PAGES) {
      throw appError("LIMIT_EXCEEDED", `A project can have ${MAX_PINNED_PAGES} pinned pages. Unpin one first.`);
    }
    return await ctx.db.insert("pinnedPages", { projectId, path, state: "taking" });
  },
});

/** The page whose picture is still wanted, or null once it was unpinned or its project is being deleted. */
export const wanted = query({
  args: { internalKey: v.string(), pinId: v.id("pinnedPages") },
  returns: v.union(v.object({ projectId: v.id("projects"), path: v.string() }), v.null()),
  handler: async (ctx, { internalKey, pinId }) => {
    validateInternalKey(internalKey);
    const pin = await ctx.db.get("pinnedPages", pinId);
    if (pin?.state !== "taking") return null;
    const project = await ctx.db.get("projects", pin.projectId);
    return project && project.deletingAt === undefined ? { projectId: pin.projectId, path: pin.path } : null;
  },
});

/**
 * Puts the picture on the pin in place of an earlier one, or says why there is
 * none; the earlier one then stays. False when nobody waits for it any more; the
 * caller then releases the upload.
 */
export const finish = mutation({
  args: {
    internalKey: v.string(),
    pinId: v.id("pinnedPages"),
    result: v.union(v.object({ pictureId: v.id("_storage") }), v.object({ note: v.string() })),
  },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, pinId, result }) => {
    validateInternalKey(internalKey);
    const pin = await ctx.db.get("pinnedPages", pinId);
    if (pin?.state !== "taking") return false;
    if ("note" in result) {
      await ctx.db.patch("pinnedPages", pinId, { state: "failed", note: result.note.slice(0, MAX_PIN_NOTE_LENGTH) });
      return true;
    }
    const file = await getUnclaimedStorage(ctx, result.pictureId);
    if (file.contentType !== "image/jpeg" || file.size > MAX_CHAT_IMAGE_BYTES) return false;
    await ctx.db.patch("pinnedPages", pinId, { state: "ready", note: undefined, pictureId: result.pictureId, takenAt: Date.now() });
    if (pin.pictureId) await releaseStorageIfUnreferenced(ctx, pin.pictureId);
    return true;
  },
});
