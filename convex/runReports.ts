import { v } from "convex/values";

import { creditsForCost } from "../src/features/billing/credits";
import { runPatches } from "../src/features/conversations/run-patch";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { runChanges } from "./checkpoints";
import { chargeAccount } from "./credits";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { addModelSpend } from "./modelSpend";
import { getOwnedProject } from "./projects";
import { runModelValidator, runTourValidator } from "./schema";

/**
 * What a model wrote about a finished run's changes, on the owner's click.
 * One row per run: `start` puts it there before the model is asked, so two
 * clicks can't pay twice, and `finish` saves the answer and charges for it in
 * one transaction.
 */

/** A report that takes longer was lost with its request. Over the route's 120 s limit. */
export const REPORT_LEASE_MS = 3 * 60_000;

/** Characters of the request and of the reply the model gets to read. */
const MAX_TEXT_CHARS = 4_000;

const reportOf = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("runReports")
    .withIndex("by_messageId", (q) => q.eq("messageId", messageId))
    .first();

/** `userId`'s finished run. Refuses anyone else's. */
async function getOwnedRun(ctx: QueryCtx, messageId: Id<"messages">, userId: string) {
  const message = await ctx.db.get("messages", messageId);
  if (!message) throw appError("NOT_FOUND", "Run not found");
  await getOwnedProject(ctx, message.projectId, userId);
  if (message.role !== "assistant" || message.status !== "completed") {
    throw appError("CONFLICT", "This run hasn't finished");
  }
  return message;
}

/** The run's report, for its dialog. Owner only. */
export const get = query({
  args: { messageId: v.id("messages") },
  returns: v.object({
    /** The run was on the owner's own key, and so is a report of it: no credits. */
    ownKey: v.boolean(),
    /** Set while the report is being written. */
    startedAt: v.union(v.number(), v.null()),
    tour: v.union(runTourValidator, v.null()),
    modelLabel: v.union(v.string(), v.null()),
    credits: v.number(),
  }),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const message = await getOwnedRun(ctx, args.messageId, identity.subject);
    const report = await reportOf(ctx, message._id);
    return {
      ownKey: Boolean(message.runModel?.keyId),
      startedAt: report && !report.tour ? report.startedAt : null,
      tour: report?.tour ?? null,
      modelLabel: report?.modelLabel ?? null,
      credits: report?.credits ?? 0,
    };
  },
});

/** What the user asked for: the newest message of theirs before the reply. */
async function requestOf(ctx: QueryCtx, reply: Doc<"messages">) {
  const request = await ctx.db
    .query("messages")
    .withIndex("by_conversationId_and_role_and_replacedAt", (q) =>
      q
        .eq("conversationId", reply.conversationId)
        .eq("role", "user")
        .eq("replacedAt", undefined)
        .lt("_creationTime", reply._creationTime))
    .order("desc")
    .first();
  return request?.content ?? "";
}

/** The run and its changes as the model reads them. `files` is null when they can't be compared (anymore). */
export const runForServer = query({
  args: { internalKey: v.string(), userId: v.string(), messageId: v.id("messages") },
  returns: v.object({
    done: v.boolean(),
    runModel: v.union(runModelValidator, v.null()),
    request: v.string(),
    reply: v.string(),
    files: v.union(
      v.null(),
      v.array(v.object({
        path: v.string(),
        status: v.union(v.literal("added"), v.literal("modified"), v.literal("deleted")),
        patch: v.optional(v.string()),
        note: v.optional(v.string()),
      })),
    ),
  }),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const message = await getOwnedRun(ctx, args.messageId, args.userId);
    const checkpoint = await ctx.db
      .query("checkpoints")
      .withIndex("by_message", (q) => q.eq("messageId", message._id))
      .first();
    const changes = checkpoint && (await runChanges(ctx, checkpoint));
    return {
      done: Boolean((await reportOf(ctx, message._id))?.tour),
      runModel: message.runModel ?? null,
      request: (await requestOf(ctx, message)).slice(0, MAX_TEXT_CHARS),
      reply: message.content.slice(0, MAX_TEXT_CHARS),
      files: changes && runPatches(changes),
    };
  },
});

/** Reserves the run's report before the model is asked. Null when it is written, or being written. */
export const start = mutation({
  args: { internalKey: v.string(), userId: v.string(), messageId: v.id("messages") },
  returns: v.union(v.id("runReports"), v.null()),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const { _id: messageId, projectId } = await getOwnedRun(ctx, args.messageId, args.userId);
    const now = Date.now();
    const report = await reportOf(ctx, messageId);
    if (report) {
      if (report.tour || now - report.startedAt < REPORT_LEASE_MS) return null;
      await ctx.db.delete("runReports", report._id);
    }
    return await ctx.db.insert("runReports", { projectId, messageId, startedAt: now });
  },
});

/**
 * Ends a report: saves the tour, or without one makes room for another try.
 * `charge` is what the model call cost on the platform's key, and is charged
 * either way, as a run's is.
 */
export const finish = mutation({
  args: {
    internalKey: v.string(),
    userId: v.string(),
    reportId: v.id("runReports"),
    tour: v.optional(runTourValidator),
    modelLabel: v.string(),
    charge: v.optional(v.object({ modelId: v.string(), costUsd: v.number() })),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, userId, reportId, tour, modelLabel, charge }) => {
    validateInternalKey(internalKey);
    const report = await ctx.db.get("runReports", reportId);
    // Saved before: a repeated call never charges twice.
    if (report?.tour) return null;

    let credits = 0;
    if (charge) {
      if (!Number.isFinite(charge.costUsd) || charge.costUsd < 0) {
        throw appError("INVALID_ARGUMENT", "Cost must be finite and not negative");
      }
      const now = Date.now();
      credits = creditsForCost(charge.costUsd);
      if (credits > 0) await chargeAccount(ctx, userId, credits, now);
      if (charge.costUsd > 0) await addModelSpend(ctx, userId, charge.modelId, charge.costUsd, now);
    }
    // Gone when the project was deleted meanwhile; the call was still made.
    if (report && tour) await ctx.db.patch("runReports", reportId, { tour, modelLabel, credits });
    else if (report) await ctx.db.delete("runReports", reportId);
    return null;
  },
});
