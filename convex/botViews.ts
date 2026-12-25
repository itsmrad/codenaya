import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { botsEnabled } from "./botRuns";
import schema from "./schema";
import { BOT_MARKS } from "../src/components/glyph/glyphs";
import { MAX_BOTS_PER_PROJECT, MAX_PARALLEL_RUNS_PER_OWNER } from "../src/features/bots/limits";

/**
 * What the bots page reads (ADR 0017). Read only, the signed-in user's own rows
 * only. Switching bots off hides none of them: the owner can still stop, edit and delete.
 */

/** As many projects as the dashboard lists. */
const MAX_PROJECTS = 500;
// shortcut: bots past this are left out (the page says so); paginate by project when someone gets there.
export const MAX_BOTS_LISTED = 200;
export const RUNS_PAGE_SIZE = 20;

const RUN_STATUSES = ["running", "completed", "failed", "stopped"] as const;

const statusValidator = schema.tables.botRuns.validator.fields.status;

/** What the menu link and the page wait for: null is no page. Asked on every page, so one row at most. */
export const pageState = query({
  args: {},
  returns: v.union(v.null(), v.literal("on"), v.literal("off")),
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    if (botsEnabled()) return "on";
    const own = await ctx.db
      .query("bots")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", identity.subject))
      .first();
    return own ? "off" : null;
  },
});

/** A bot's newest run. A run that never started has no `startedAt`, so it sits apart in the index. */
async function lastRunOf(ctx: QueryCtx, botId: Id<"bots">) {
  const newest = (started: boolean) =>
    ctx.db
      .query("botRuns")
      .withIndex("by_botId_and_startedAt", (q) =>
        started ? q.eq("botId", botId).gt("startedAt", 0) : q.eq("botId", botId).eq("startedAt", undefined),
      )
      .order("desc")
      .first();
  const [started, unstarted] = [await newest(true), await newest(false)];
  const run =
    started && unstarted
      ? started._creationTime > unstarted._creationTime ? started : unstarted
      : (started ?? unstarted);
  return run ? { runId: run._id, status: run.status, at: run.startedAt ?? run._creationTime } : null;
}

const botViewValidator = schema.tables.bots.validator.extend({
  _id: v.id("bots"),
  _creationTime: v.number(),
  lastRun: v.union(v.null(), v.object({ runId: v.id("botRuns"), status: statusValidator, at: v.number() })),
});

/** The user's projects, newest first, and the bots in them. */
export const list = query({
  args: {},
  returns: v.object({
    projects: v.array(v.object({ _id: v.id("projects"), name: v.string() })),
    bots: v.array(botViewValidator),
    truncated: v.boolean(),
  }),
  handler: async (ctx) => {
    const { subject } = await verifyAuth(ctx);
    const projects = (
      await ctx.db
        .query("projects")
        .withIndex("by_owner", (q) => q.eq("ownerId", subject))
        .order("desc")
        .take(MAX_PROJECTS)
    ).filter((project) => project.deletingAt === undefined && project.archivedAt === undefined);

    const bots: Doc<"bots">[] = [];
    for (const project of projects) {
      const rows = await ctx.db
        .query("bots")
        .withIndex("by_projectId", (q) => q.eq("projectId", project._id))
        .take(MAX_BOTS_PER_PROJECT);
      bots.push(...rows.filter((bot) => bot.ownerId === subject));
      if (bots.length > MAX_BOTS_LISTED) break;
    }

    return {
      projects: projects.map(({ _id, name }) => ({ _id, name })),
      bots: await Promise.all(
        bots.slice(0, MAX_BOTS_LISTED).map(async (bot) => ({ ...bot, lastRun: await lastRunOf(ctx, bot._id) })),
      ),
      truncated: bots.length > MAX_BOTS_LISTED,
    };
  },
});

/**
 * One page of the user's runs across all projects, newest first; `before` is the
 * last page's `olderThan`. The index is ordered by status first, so this takes a
 * page from each status and keeps the newest of them.
 */
export const runs = query({
  args: { before: v.optional(v.number()) },
  returns: v.object({
    runs: v.array(
      schema.tables.botRuns.validator
        .pick("botName", "projectId", "status", "stoppedBy", "error", "startedAt", "endedAt", "trigger", "handoff", "trial", "suggests", "nothingToReport", "conversationId")
        .extend({
          _id: v.id("botRuns"),
          _creationTime: v.number(),
          /** Null when the project is gone or no longer the user's. */
          projectName: v.union(v.null(), v.string()),
          /** Absent once the bot is deleted. */
          mark: v.optional(v.string()),
          /** The name of the bot that handed this run its work. */
          sentBy: v.optional(v.string()),
        }),
    ),
    olderThan: v.union(v.null(), v.number()),
  }),
  handler: async (ctx, { before = Number.MAX_SAFE_INTEGER }) => {
    const { subject } = await verifyAuth(ctx);
    const perStatus = await Promise.all(
      RUN_STATUSES.map((status) =>
        ctx.db
          .query("botRuns")
          .withIndex("by_ownerId_and_status", (q) =>
            q.eq("ownerId", subject).eq("status", status).lt("_creationTime", before),
          )
          .order("desc")
          .take(RUNS_PAGE_SIZE + 1),
      ),
    );
    const rows = perStatus.flat().sort((a, b) => b._creationTime - a._creationTime);
    const page = rows.slice(0, RUNS_PAGE_SIZE);

    const projects = new Map<Id<"projects">, string | null>();
    const marks = new Map<Id<"bots">, string | undefined>();
    for (const { projectId, botId } of page) {
      if (!projects.has(projectId)) {
        const project = await ctx.db.get("projects", projectId);
        const mine = project?.ownerId === subject && project.deletingAt === undefined;
        projects.set(projectId, mine ? project.name : null);
      }
      if (!marks.has(botId)) {
        const bot = await ctx.db.get("bots", botId);
        // A bot saved without a mark wears the first one; only a deleted bot has none.
        marks.set(botId, bot ? (bot.mark ?? BOT_MARKS[0]) : undefined);
      }
    }

    return {
      runs: await Promise.all(
        page.map(async (run) => {
          const { _id, _creationTime, botName, projectId, status, stoppedBy, error, startedAt, endedAt, trigger } = run;
          // Admission only chains runs of one owner and project.
          const sender = run.parentRunId && (await ctx.db.get("botRuns", run.parentRunId));
          return {
            _id, _creationTime, botName, projectId, status, stoppedBy, error, startedAt, endedAt, trigger,
            handoff: run.handoff, trial: run.trial, suggests: run.suggests, nothingToReport: run.nothingToReport,
            conversationId: run.conversationId,
            sentBy: sender?.botName,
            projectName: projects.get(projectId) ?? null,
            mark: marks.get(run.botId),
          };
        }),
      ),
      olderThan: rows.length > RUNS_PAGE_SIZE ? page[page.length - 1]._creationTime : null,
    };
  },
});

/** How many of the user's bot runs are going: what Stop all would stop. */
export const runningCount = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const { subject } = await verifyAuth(ctx);
    // Admission never lets an owner have more.
    const running = await ctx.db
      .query("botRuns")
      .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", subject).eq("status", "running"))
      .take(MAX_PARALLEL_RUNS_PER_OWNER);
    return running.length;
  },
});
