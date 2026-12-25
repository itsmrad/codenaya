import { v } from "convex/values";

import { mutation, query } from "./_generated/server";
import { validateInternalKey } from "./internalKey";
import { addModelSpend } from "./modelSpend";
import { getOwnedProject } from "./projects";
import { sketchContentValidator } from "./schema";
import { verifyAuth } from "./auth";

/**
 * Sketches of new apps (#347): one per project, made by a small model beside the first run
 * and shown until the real app is there. The platform pays, so the user is charged 0 credits
 * and the numbers here are the limit.
 */

/** Sketches per user in any 24 hours. */
export const MAX_SKETCHES_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Later than this it is only counted: the real app is close. */
export const SKETCH_DEADLINE_MS = 15_000;

/** Right before the call: whether this run's project gets a sketch. Its row counts toward the limit from here. */
export const reserve = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), projectId: v.id("projects") },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId, projectId }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    const project = await ctx.db.get("projects", projectId);
    if (message?.projectId !== projectId || message.status !== "processing" || message.mode === "plan") return false;
    if (message.runModel?.keyId || !project?.firstBuildPending || project.deletingAt !== undefined) return false;

    const existing = await ctx.db.query("sketches").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).first();
    if (existing) return false;
    const recent = await ctx.db
      .query("sketches")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", project.ownerId).gt("_creationTime", Date.now() - DAY_MS))
      .take(MAX_SKETCHES_PER_DAY);
    if (recent.length === MAX_SKETCHES_PER_DAY) return false;

    await ctx.db.insert("sketches", { ownerId: project.ownerId, projectId });
    return true;
  },
});

/** After the call: what it cost, and the sketch while it is still of use. Counted once. */
export const finish = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    modelId: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costUsd: v.number(),
    /** Left out when the model's answer wasn't a sketch. */
    content: v.optional(sketchContentValidator),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, content, ...usage }) => {
    validateInternalKey(internalKey);
    const row = await ctx.db.query("sketches").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).unique();
    // Deleted with its project since, or a repeated call.
    if (!row || row.modelId !== undefined) return null;
    const now = Date.now();
    const inTime = now - row._creationTime < SKETCH_DEADLINE_MS;
    await ctx.db.patch("sketches", row._id, { ...usage, ...(content && inTime ? { content } : {}) });
    await addModelSpend(ctx, row.ownerId, usage.modelId, usage.costUsd, now);
    return null;
  },
});

/** The owner's project's sketch, or null while there is none. */
export const getForProject = query({
  args: { projectId: v.id("projects") },
  returns: v.union(sketchContentValidator, v.null()),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    const row = await ctx.db.query("sketches").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).unique();
    return row?.content ?? null;
  },
});
