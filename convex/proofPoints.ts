import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { validateInternalKey } from "./internalKey";
import { readRun } from "./messageSteps";
import { getUnclaimedStorage, releaseBlobs } from "./projectCascade";
import { proofPointValidator } from "./schema";
import { MAX_CHAT_IMAGE_BYTES, isChatImageType } from "../src/features/conversations/chat-images";
import { MAX_PROOF_POINTS, clampProofResult, clampProofTexts, currentProof } from "../src/features/conversations/proof-points";

/** Runs of a project whose pictures are kept. Older receipts keep their words. */
export const MAX_PICTURED_RUNS = 10;

const runningReply = async (ctx: MutationCtx, messageId: Id<"messages">) => {
  const message = await ctx.db.get("messages", messageId);
  return message?.role === "assistant" && message.status === "processing" && message.replacedAt === undefined ? message : null;
};

/** Puts what the run has to prove (#348) on its reply. Only while it runs, so a late write can't change a stopped or replaced one. */
export const start = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), texts: v.array(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId, texts }) => {
    validateInternalKey(internalKey);
    if (!(await runningReply(ctx, messageId))) return false;
    await ctx.db.patch("messages", messageId, {
      proofPoints: clampProofTexts(texts).map((text) => ({ text, status: "unchecked" as const })),
    });
    return true;
  },
});

/** The pictures of a project's points: at most the kept runs' and one more run's, unless something went wrong. */
const provingImages = (ctx: MutationCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("chatImages")
    // An absent field sorts before every value.
    .withIndex("by_projectId_and_proofOf", (q) => q.eq("projectId", projectId).gt("proofOf", undefined))
    .take(2 * MAX_PICTURED_RUNS * MAX_PROOF_POINTS);

const dropImages = async (ctx: MutationCtx, images: Doc<"chatImages">[]) => {
  for (const { _id } of images) await ctx.db.delete("chatImages", _id);
  await releaseBlobs(ctx, images.map(({ storageId }) => storageId));
};

/**
 * What came of the points, in their order, in place of an earlier check of this
 * run. False when the reply can't take it; the caller then releases the uploads.
 */
export const finish = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), results: v.array(proofPointValidator.omit("text")) },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId, results }) => {
    validateInternalKey(internalKey);
    const message = await runningReply(ctx, messageId);
    const project = message && (await ctx.db.get("projects", message.projectId));
    if (!project || message.proofPoints?.length !== results.length) return false;
    const projectId = project._id;

    const pictures = results.flatMap(({ pictureId }) => pictureId ?? []);
    for (const pictureId of pictures) {
      const file = await getUnclaimedStorage(ctx, pictureId);
      if (!isChatImageType(file.contentType) || file.size > MAX_CHAT_IMAGE_BYTES) return false;
    }
    await ctx.db.patch("messages", messageId, {
      proofPoints: message.proofPoints.map(({ text }, index) => ({ text, ...clampProofResult(results[index]) })),
      proofCheckedAt: Date.now(),
    });

    const kept = await provingImages(ctx, projectId);
    await dropImages(ctx, kept.filter(({ proofOf }) => proofOf === messageId));
    for (const storageId of pictures) {
      await ctx.db.insert("chatImages", { storageId, projectId, ownerId: project.ownerId, proofOf: messageId });
    }
    if (pictures.length === 0) return true;

    const newest = new Map<Id<"messages">, number>();
    for (const { proofOf, _creationTime } of kept) {
      if (proofOf && proofOf !== messageId) newest.set(proofOf, Math.max(_creationTime, newest.get(proofOf) ?? 0));
    }
    const old = new Set([...newest].sort(([, a], [, b]) => b - a).slice(MAX_PICTURED_RUNS - 1).map(([id]) => id));
    for (const id of old) {
      const reply = await ctx.db.get("messages", id);
      if (reply?.proofPoints) {
        await ctx.db.patch("messages", id, { proofPoints: reply.proofPoints.map((point) => ({ ...point, pictureId: undefined })) });
      }
    }
    await dropImages(ctx, kept.filter(({ proofOf }) => proofOf && old.has(proofOf)));
    return true;
  },
});

/** The points as they stand at the end of the run, for its reply. */
export const standing = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.array(proofPointValidator.pick("text", "status")),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (!message?.proofPoints) return [];
    const { steps } = await readRun(ctx, message);
    return currentProof(message.proofPoints, message.proofCheckedAt, steps).map(({ text, status }) => ({ text, status }));
  },
});

/** Adds the address of each point's picture. Only for the project's owner. */
export const withProofPictures = async <T extends Doc<"messages">>(ctx: QueryCtx, messages: T[]) =>
  await Promise.all(messages.map(async (message) => {
    if (!message.proofPoints?.some(({ pictureId }) => pictureId)) return message;
    const urls = await Promise.all(message.proofPoints.map(async ({ pictureId }) => pictureId ? await ctx.storage.getUrl(pictureId) : null));
    return { ...message, proofPictureUrls: urls };
  }));
