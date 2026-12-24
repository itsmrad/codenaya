import { type Infer, v } from "convex/values";

import { creditsForCost } from "../src/features/billing/credits";
import { runPatches } from "../src/features/conversations/run-patch";
import {
  REPOSITORY_INSTRUCTION_PATHS,
  buildProjectInstructionsSection,
  buildRepositoryInstructionsSection,
} from "../src/features/projects/instructions";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { MAX_CHECKPOINTS_PER_PROJECT, changesOfRuns } from "./checkpoints";
import { chargeAccount } from "./credits";
import { appError } from "./errors";
import { readFileContent } from "./fileContents";
import { findSibling } from "./files";
import { validateInternalKey } from "./internalKey";
import { addModelSpend } from "./modelSpend";
import { getOwnedProject } from "./projects";
import { runModelValidator, runProblemValidator, runTourValidator } from "./schema";

/**
 * What a model wrote about a finished run's changes, on the owner's click: a
 * tour of them, or a second model's review. One row per run and kind: `start` puts it there before the model is asked, so two
 * clicks can't pay twice, and `finish` saves the answer and charges for it in
 * one transaction.
 */

/** A report that takes longer was lost with its request. Over the route's 120 s limit. */
export const REPORT_LEASE_MS = 3 * 60_000;

/** Characters of the request and of the reply the model gets to read. */
const MAX_TEXT_CHARS = 4_000;

/** Most runs one review reads together. The changes themselves are capped by `runPatches`. */
export const MAX_REVIEW_RUNS = 8;

/** Unchanged lines around a change a reviewer sees, so it doesn't report what stands right beside it. */
const REVIEW_CONTEXT_LINES = 12;

/** Which report: absent for the tour. */
const kindValidator = v.optional(v.literal("review"));
type Kind = Infer<typeof kindValidator>;

const reportOf = (ctx: QueryCtx, messageId: Id<"messages">, kind?: Kind) =>
  ctx.db
    .query("runReports")
    .withIndex("by_messageId_and_kind", (q) => q.eq("messageId", messageId).eq("kind", kind))
    .first();

const isWritten = (report: Doc<"runReports"> | null) => Boolean(report?.tour ?? report?.problems);

/** `userId`'s finished run. Refuses anyone else's. */
async function getOwnedRun(ctx: QueryCtx, messageId: Id<"messages">, userId: string) {
  const message = await ctx.db.get("messages", messageId);
  if (!message) throw appError("NOT_FOUND", "Run not found");
  const project = await getOwnedProject(ctx, message.projectId, userId);
  if (message.role !== "assistant" || message.status !== "completed") {
    throw appError("CONFLICT", "This run hasn't finished");
  }
  return { message, project };
}

const checkpointOf = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("checkpoints")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .first();

/**
 * The runs a review of `run` reads, oldest first: every one since the
 * project's last review, or just this one when there was none.
 */
async function runsToReview(ctx: QueryCtx, run: Doc<"checkpoints">) {
  const earlier = await ctx.db
    .query("checkpoints")
    .withIndex("by_project", (q) => q.eq("projectId", run.projectId).lt("_creationTime", run._creationTime))
    .order("desc")
    .take(MAX_CHECKPOINTS_PER_PROJECT);
  const runs = [run];
  for (const checkpoint of earlier) {
    // Taken before a restore, a pull or a delete, not before a run.
    if (!checkpoint.messageId) continue;
    if (isWritten(await reportOf(ctx, checkpoint.messageId, "review"))) {
      return runs.slice(0, MAX_REVIEW_RUNS).reverse();
    }
    runs.push(checkpoint);
  }
  return [run];
}

/** The run's report, for its dialog. Owner only. */
export const get = query({
  args: { messageId: v.id("messages"), kind: kindValidator },
  returns: v.object({
    /** The run was on the owner's own key, and so is a report of it: no credits. */
    ownKey: v.boolean(),
    /** Set while the report is being written. */
    startedAt: v.union(v.number(), v.null()),
    tour: v.union(runTourValidator, v.null()),
    problems: v.union(v.array(runProblemValidator), v.null()),
    /** For a review not written yet: how many runs it would read. */
    runs: v.number(),
    modelLabel: v.union(v.string(), v.null()),
    credits: v.number(),
  }),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const { message } = await getOwnedRun(ctx, args.messageId, identity.subject);
    const report = await reportOf(ctx, message._id, args.kind);
    const written = isWritten(report);
    const checkpoint = args.kind === "review" && !written ? await checkpointOf(ctx, message._id) : null;
    return {
      ownKey: Boolean(message.runModel?.keyId),
      startedAt: report && !written ? report.startedAt : null,
      tour: report?.tour ?? null,
      problems: report?.problems ?? null,
      runs: checkpoint ? (await runsToReview(ctx, checkpoint)).length : 1,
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

/** The owner's saved instructions and the project's own instruction file, as a run gets them. */
async function guidanceOf(ctx: QueryCtx, project: Doc<"projects">) {
  const saved = buildProjectInstructionsSection(project.instructions, project.notes);
  for (const name of REPOSITORY_INSTRUCTION_PATHS) {
    const file = await findSibling(ctx, { projectId: project._id, parentId: undefined, name, type: "file" });
    const section = buildRepositoryInstructionsSection(name, (file && (await readFileContent(ctx, file))) ?? "");
    if (section) return saved + section;
  }
  return saved;
}

/** The run and its changes as the model reads them. `files` is null when they can't be compared (anymore). */
export const runForServer = query({
  args: { internalKey: v.string(), userId: v.string(), messageId: v.id("messages"), kind: kindValidator },
  returns: v.object({
    done: v.boolean(),
    runModel: v.union(runModelValidator, v.null()),
    request: v.string(),
    reply: v.string(),
    /** For a review: what the project asks of its code. */
    guidance: v.string(),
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
    const { message, project } = await getOwnedRun(ctx, args.messageId, args.userId);
    const review = args.kind === "review";
    const checkpoint = await checkpointOf(ctx, message._id);
    const runs = checkpoint && (review ? await runsToReview(ctx, checkpoint) : [checkpoint]);
    const changes = runs && (await changesOfRuns(ctx, runs));
    // The label is the start of the request that began the run.
    const earlier = (runs ?? []).slice(0, -1).map(({ label }) => `Earlier: ${label}\n`);
    return {
      done: isWritten(await reportOf(ctx, message._id, args.kind)),
      runModel: message.runModel ?? null,
      request: earlier.join("") + (await requestOf(ctx, message)).slice(0, MAX_TEXT_CHARS),
      reply: message.content.slice(0, MAX_TEXT_CHARS),
      guidance: review ? await guidanceOf(ctx, project) : "",
      files: changes && runPatches(changes, review ? REVIEW_CONTEXT_LINES : undefined),
    };
  },
});

/** Reserves the run's report before the model is asked. Null when it is written, or being written. */
export const start = mutation({
  args: { internalKey: v.string(), userId: v.string(), messageId: v.id("messages"), kind: kindValidator },
  returns: v.union(v.id("runReports"), v.null()),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const { message: { _id: messageId, projectId } } = await getOwnedRun(ctx, args.messageId, args.userId);
    const { kind } = args;
    const now = Date.now();
    const report = await reportOf(ctx, messageId, kind);
    if (report) {
      if (isWritten(report) || now - report.startedAt < REPORT_LEASE_MS) return null;
      await ctx.db.delete("runReports", report._id);
    }
    return await ctx.db.insert("runReports", { projectId, messageId, kind, startedAt: now });
  },
});

/**
 * Ends a report: saves the tour or the problems, or without them makes room for another try.
 * `charge` is what the model call cost on the platform's key, and is charged
 * either way, as a run's is.
 */
export const finish = mutation({
  args: {
    internalKey: v.string(),
    userId: v.string(),
    reportId: v.id("runReports"),
    tour: v.optional(runTourValidator),
    problems: v.optional(v.array(runProblemValidator)),
    modelLabel: v.string(),
    charge: v.optional(v.object({ modelId: v.string(), costUsd: v.number() })),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, userId, reportId, tour, problems, modelLabel, charge }) => {
    validateInternalKey(internalKey);
    const report = await ctx.db.get("runReports", reportId);
    // Saved before: a repeated call never charges twice.
    if (isWritten(report)) return null;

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
    if (report && (tour ?? problems)) await ctx.db.patch("runReports", reportId, { tour, problems, modelLabel, credits });
    else if (report) await ctx.db.delete("runReports", reportId);
    return null;
  },
});

/** What the owner did with one problem of a review; without a `state` it is open again. */
export const setProblemState = mutation({
  args: {
    messageId: v.id("messages"),
    index: v.number(),
    state: runProblemValidator.fields.state,
  },
  returns: v.null(),
  handler: async (ctx, { messageId, index, state }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedRun(ctx, messageId, identity.subject);
    const report = await reportOf(ctx, messageId, "review");
    if (!report?.problems?.[index]) throw appError("NOT_FOUND", "Problem not found");
    await ctx.db.patch("runReports", report._id, {
      problems: report.problems.map((problem, i) => (i === index ? { ...problem, state } : problem)),
    });
    return null;
  },
});
