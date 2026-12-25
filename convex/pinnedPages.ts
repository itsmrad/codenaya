import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getUnclaimedStorage, releaseStorageIfUnreferenced } from "./projectCascade";
import { dropProjectPicture, pictureRow, setProjectPicture } from "./projectPictures";
import { getOwnedProject } from "./projects";
import { pinCheckValidator } from "./schema";
import { MAX_CHAT_IMAGE_BYTES } from "../src/features/conversations/chat-images";
import { MAX_PINNED_PAGES, MAX_PIN_NOTE_LENGTH, cleanPinPath } from "../src/features/pinned-pages/pinned-pages";

/**
 * Pages of an app the user wants to stay as they are (#349), each with a picture
 * of how it looks. Pictures are taken by a job (`take-pin-picture`), started
 * through /api/pinned-pages, which rate-limits. Only the owner ever gets one.
 */

const pinsOf = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db.query("pinnedPages").withIndex("by_projectId_and_path", (q) => q.eq("projectId", projectId)).take(MAX_PINNED_PAGES);

/** Where the picture of how a page last differed is kept: one per pin, so a newer one takes its place. */
const changeKey = (pinId: Id<"pinnedPages">) => `pin:${pinId}`;

const isJpeg = async (ctx: MutationCtx, storageId: Id<"_storage">) => {
  const file = await getUnclaimedStorage(ctx, storageId);
  return file.contentType === "image/jpeg" && file.size <= MAX_CHAT_IMAGE_BYTES;
};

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
    await dropProjectPicture(ctx, pin.projectId, changeKey(pinId));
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
    if (!(await isJpeg(ctx, result.pictureId))) return false;
    await ctx.db.patch("pinnedPages", pinId, {
      state: "ready", note: undefined, pictureId: result.pictureId, takenAt: Date.now(), changedIn: undefined,
    });
    if (pin.pictureId) await releaseStorageIfUnreferenced(ctx, pin.pictureId);
    // It differed from the picture that is gone now.
    await dropProjectPicture(ctx, pin.projectId, changeKey(pinId));
    return true;
  },
});

/** The pins there is a picture to compare with. One that is being taken again is about to be replaced. */
const comparable = async (ctx: QueryCtx, projectId: Id<"projects">) =>
  (await pinsOf(ctx, projectId)).flatMap((pin) => pin.pictureId && pin.state !== "taking" ? { ...pin, pictureId: pin.pictureId } : []);

/** Says on a finished run that its pinned pages are being compared. The owner, or null when there is nothing to compare. */
export const startComparison = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (message?.role !== "assistant" || message.status !== "completed") return null;
    const project = await ctx.db.get("projects", message.projectId);
    if (!project || project.deletingAt !== undefined || (await comparable(ctx, project._id)).length === 0) return null;
    await ctx.db.patch("messages", messageId, { pinCheck: { state: "running", pages: [] } });
    return project.ownerId;
  },
});

/** What to compare after a run, or null once nobody waits for it: every page unpinned, or the chat or project gone. */
export const comparison = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.union(v.null(), v.object({
    projectId: v.id("projects"),
    /** The files are no longer this run's: a newer run, a restore or a pull came after it. */
    superseded: v.boolean(),
    pins: v.array(v.object({ pinId: v.id("pinnedPages"), path: v.string(), pictureId: v.id("_storage"), pictureUrl: v.union(v.string(), v.null()) })),
  })),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (message?.pinCheck?.state !== "running") return null;
    const { projectId } = message;
    const project = await ctx.db.get("projects", projectId);
    if (!project || project.deletingAt !== undefined) return null;
    const pins = await comparable(ctx, projectId);
    if (pins.length === 0) return null;
    // One is taken before each of these.
    const newest = await ctx.db.query("checkpoints").withIndex("by_project", (q) => q.eq("projectId", projectId)).order("desc").first();
    return {
      projectId,
      superseded: newest !== null && newest.messageId !== messageId && newest._creationTime > message._creationTime,
      pins: await Promise.all(pins.map(async ({ _id, path, pictureId }) => ({
        pinId: _id, path, pictureId, pictureUrl: await ctx.storage.getUrl(pictureId),
      }))),
    };
  },
});

/** What came of a comparison, or why there is none. False when the run can't take it; the caller then releases the uploads. */
export const finishComparison = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    note: v.optional(v.string()),
    pages: v.array(pinCheckValidator.fields.pages.element.omit("path").extend({
      /** The picture it was compared with. */
      pinnedId: v.id("_storage"),
      /** How it looks now, when that differs. */
      pictureId: v.optional(v.id("_storage")),
    })),
  },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId, note, pages }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (message?.pinCheck?.state !== "running") return false;
    const project = await ctx.db.get("projects", message.projectId);
    if (!project || project.deletingAt !== undefined) return false;
    for (const { pictureId } of pages) if (pictureId && !(await isJpeg(ctx, pictureId))) return false;

    const compared: NonNullable<Doc<"messages">["pinCheck"]>["pages"] = [];
    for (const { pinId, pinnedId, pictureId, result, note: pageNote } of pages.slice(0, MAX_PINNED_PAGES)) {
      const pin = await ctx.db.get("pinnedPages", pinId);
      // Unpinned meanwhile, or pinned as it looks now: there is nothing left to say about it.
      if (pin?.projectId !== project._id || pin.pictureId !== pinnedId) {
        if (pictureId) await releaseStorageIfUnreferenced(ctx, pictureId);
        continue;
      }
      if (pictureId) {
        await setProjectPicture(ctx, { projectId: project._id, key: changeKey(pinId), storageId: pictureId });
        await ctx.db.patch("pinnedPages", pinId, { changedIn: messageId });
      }
      compared.push({ pinId, path: pin.path, result, ...(pageNote ? { note: pageNote.slice(0, MAX_PIN_NOTE_LENGTH) } : {}) });
    }
    await ctx.db.patch("messages", messageId, {
      pinCheck: { state: "done", pages: compared, ...(note ? { note: note.slice(0, MAX_PIN_NOTE_LENGTH) } : {}) },
    });
    return true;
  },
});

/** Adds the two pictures of each page that differed, while they are the newest. Only for the project's owner. */
export const withPinPictures = async <T extends Doc<"messages">>(ctx: QueryCtx, messages: T[]) => {
  const changed = messages.find(({ pinCheck }) => pinCheck?.pages.some(({ result }) => result === "changed"));
  if (!changed) return messages;
  // All of one chat, so of one project.
  const pins = await pinsOf(ctx, changed.projectId);
  return await Promise.all(messages.map(async (message) => {
    const own = pins.filter(({ changedIn }) => changedIn === message._id);
    if (own.length === 0) return message;
    const pinPictures = (await Promise.all(own.map(async ({ _id, pictureId }) => {
      const after = await pictureRow(ctx, message.projectId, changeKey(_id));
      const urls = pictureId && after && await Promise.all([ctx.storage.getUrl(pictureId), ctx.storage.getUrl(after.storageId)]);
      return urls && urls[0] && urls[1] ? { pinId: _id, before: urls[0], after: urls[1] } : [];
    }))).flat();
    return { ...message, pinPictures };
  }));
};
