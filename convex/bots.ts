import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { assertModelChoice } from "./aiProviders";
import { verifyAuth } from "./auth";
import { deleteEventsOfBot } from "./botEvents";
import { runOfMessage, stoppedRunsValidator } from "./botRunEnd";
import { stopRunsOfBot } from "./botRuns";
import { appError } from "./errors";
import { MAX_PROJECT_CONNECTIONS } from "./integrations";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import schema, { botFieldsValidator } from "./schema";
import { resolveProjectSkills } from "./skills";
import {
  BOT_NOTES_MAX_LENGTH, CLOSED_SUGGESTIONS_KEPT, MAX_BOTS_PER_PROJECT, MAX_SUGGESTIONS, SAVE_NOTES_TOOL, SUGGESTION_MAX_LENGTH, validateBot,
} from "../src/features/bots/limits";
import { nextRunAt } from "../src/features/bots/schedule";

/** The bots an owner sets up in a project (ADR 0017). Their runs are in `botRuns.ts`. */

const botValidator = schema.tables.bots.validator.extend({
  _id: v.id("bots"),
  _creationTime: v.number(),
});

/** The owner's bot and its project; a bot whose project is being deleted counts as gone. */
export async function getOwnedBot(ctx: QueryCtx | MutationCtx, botId: string, ownerId: string) {
  const id = ctx.db.normalizeId("bots", botId);
  const bot = id && (await ctx.db.get("bots", id));
  if (!bot || bot.ownerId !== ownerId) throw appError("NOT_FOUND", "Bot not found");
  return { bot, project: await getOwnedProject(ctx, bot.projectId, ownerId) };
}

/** Oldest first. */
const botsOfProject = (ctx: QueryCtx | MutationCtx, projectId: Id<"projects">) =>
  ctx.db
    .query("bots")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(MAX_BOTS_PER_PROJECT);

type BotFields = typeof botFieldsValidator.type;

/** `fields`, trimmed and without repeated names, or an error naming what is wrong. */
function parseFields(fields: BotFields): BotFields {
  const parsed = {
    ...fields,
    name: fields.name.trim(),
    instructions: fields.instructions.trim(),
    toolNames: [...new Set(fields.toolNames)],
    skillKeys: [...new Set(fields.skillKeys)],
    connectionIds: [...new Set(fields.connectionIds)],
    handoffBotIds: fields.handoffBotIds && [...new Set(fields.handoffBotIds)],
  };
  const error = validateBot(parsed);
  if (error) throw appError("INVALID_ARGUMENT", error);
  return parsed;
}

/** Refuses a model, skill, connection or bot the project's owner can't use there. `self`: the bot being changed. */
async function assertPicks(
  ctx: MutationCtx,
  project: Doc<"projects">,
  picks: Partial<Pick<BotFields, "model" | "skillKeys" | "connectionIds" | "handoffBotIds">>,
  self?: Id<"bots">,
) {
  if (picks.model) await assertModelChoice(ctx, picks.model, project.ownerId);
  if (picks.skillKeys?.length) {
    const known = new Set<string>((await resolveProjectSkills(ctx, project)).map((skill) => skill.key));
    if (picks.skillKeys.some((key) => !known.has(key))) {
      throw appError("INVALID_ARGUMENT", "A selected skill isn't available in this project");
    }
  }
  if (picks.connectionIds?.length) {
    const links = await ctx.db
      .query("projectConnections")
      .withIndex("by_project", (q) => q.eq("projectId", project._id))
      .take(MAX_PROJECT_CONNECTIONS);
    const known = new Set(links.map((link) => link._id));
    if (picks.connectionIds.some((id) => !known.has(id))) {
      throw appError("INVALID_ARGUMENT", "A selected connection isn't linked to this project");
    }
  }
  if (picks.handoffBotIds?.length) {
    const others = (await botsOfProject(ctx, project._id)).filter((bot) => bot._id !== self);
    if (picks.handoffBotIds.some((id) => !others.some((bot) => bot._id === id))) {
      throw appError("INVALID_ARGUMENT", "A bot can only hand work to other bots in this project");
    }
  }
}

/** The project's bots, oldest first. */
export const list = query({
  args: { projectId: v.id("projects") },
  returns: v.array(botValidator),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    return await botsOfProject(ctx, projectId);
  },
});

export const get = query({
  args: { botId: v.id("bots") },
  returns: botValidator,
  handler: async (ctx, { botId }) => {
    const identity = await verifyAuth(ctx);
    return (await getOwnedBot(ctx, botId, identity.subject)).bot;
  },
});

export const create = mutation({
  args: botFieldsValidator.extend({ projectId: v.id("projects") }).fields,
  returns: v.id("bots"),
  handler: async (ctx, { projectId, ...input }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    const fields = parseFields(input);
    await assertPicks(ctx, project, fields);

    if ((await botsOfProject(ctx, projectId)).length === MAX_BOTS_PER_PROJECT) {
      throw appError("LIMIT_EXCEEDED", `A project can have at most ${MAX_BOTS_PER_PROJECT} bots`);
    }

    return await ctx.db.insert("bots", {
      ...fields,
      projectId,
      ownerId: project.ownerId,
      consecutiveFailures: 0,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Changes the given fields. Only the picks being changed are checked against
 * the project, so a skill, connection or bot removed since doesn't block a rename.
 */
export const update = mutation({
  args: botFieldsValidator.partial().extend({ botId: v.id("bots") }).fields,
  returns: v.null(),
  handler: async (ctx, { botId, ...changes }) => {
    const identity = await verifyAuth(ctx);
    const { bot, project } = await getOwnedBot(ctx, botId, identity.subject);
    const { name, mark, instructions, model, toolNames, skillKeys, connectionIds, handoffBotIds, creditsPerRun, creditsPerDay, enabled } = bot;
    const fields = parseFields({
      name, mark, instructions, model, toolNames, skillKeys, connectionIds, handoffBotIds, creditsPerRun, creditsPerDay, enabled,
      ...changes,
    });
    await assertPicks(ctx, project, changes, botId);

    const now = Date.now();
    const switchedOn = fields.enabled && !bot.enabled;
    await ctx.db.patch("bots", botId, {
      ...fields,
      ...(switchedOn ? { consecutiveFailures: 0 } : {}),
      // Any save: the owner may have raised the limit these runs ended at.
      handoffMisses: undefined,
      // A time that passed while the bot was off must not start it now.
      ...(switchedOn && bot.schedule?.nextRunAt !== undefined
        ? { schedule: { ...bot.schedule, nextRunAt: nextRunAt(bot.schedule, now) } }
        : {}),
      updatedAt: now,
    });
    return null;
  },
});

/** Forgets what the bot noted. A run in progress was given the old notes, so `saveNotes` refuses it from here on. */
export const clearNotes = mutation({
  args: { botId: v.id("bots") },
  returns: v.null(),
  handler: async (ctx, { botId }) => {
    const identity = await verifyAuth(ctx);
    const { bot } = await getOwnedBot(ctx, botId, identity.subject);
    await ctx.db.patch("bots", bot._id, { notes: undefined, notesClearedAt: Date.now() });
    return null;
  },
});

/**
 * Replaces the notes of the bot whose run is behind `messageId`: the caller names
 * no bot, so a run can't reach another one's. Returns what to tell the model when
 * it can't, or null.
 */
export const saveNotes = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), notes: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { internalKey, messageId, ...args }) => {
    validateInternalKey(internalKey);
    const run = await runOfMessage(ctx, messageId);
    const bot = run && (await ctx.db.get("bots", run.botId));
    if (!bot || run.status !== "running") return "This run was stopped.";
    if (run.trial) return "This is a trial, so nothing is saved.";
    if (run.suggests) return "This run only looks around, so it saves no notes.";
    // The owner may have unticked it since the run started.
    if (!bot.toolNames.includes(SAVE_NOTES_TOOL)) return "This bot may no longer keep notes.";
    if (bot.notesClearedAt !== undefined && run._creationTime <= bot.notesClearedAt) {
      return "The owner cleared the notes during this run, so it can't save any. The next run can.";
    }
    const notes = args.notes.trim();
    if (notes.length > BOT_NOTES_MAX_LENGTH) {
      return `The notes are ${notes.length} characters and can be at most ${BOT_NOTES_MAX_LENGTH}. Nothing was saved: shorten them and call again.`;
    }
    await ctx.db.patch("bots", bot._id, { notes: notes || undefined });
    return null;
  },
});

/**
 * Replaces what the bot behind `messageId` suggests. Those its owner closed stay
 * known, and are left out when they come again. Returns what to tell the model
 * when it can't, or null.
 */
export const saveSuggestions = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), suggestions: v.array(v.string()) },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { internalKey, messageId, suggestions }) => {
    validateInternalKey(internalKey);
    const run = await runOfMessage(ctx, messageId);
    const bot = run && (await ctx.db.get("bots", run.botId));
    if (!bot || run.status !== "running") return "This run was stopped.";
    if (!run.suggests) return "This run can't suggest work.";
    const texts = [...new Set(suggestions.map((text) => text.trim()).filter(Boolean))];
    if (texts.length > MAX_SUGGESTIONS) return `At most ${MAX_SUGGESTIONS} suggestions. Nothing was saved: pick the best and call again.`;
    if (texts.some((text) => text.length > SUGGESTION_MAX_LENGTH)) {
      return `A suggestion can have at most ${SUGGESTION_MAX_LENGTH} characters. Nothing was saved: shorten them and call again.`;
    }
    const closed = (bot.suggestions ?? []).filter((suggestion) => suggestion.closed);
    const open = texts.filter((text) => !closed.some((suggestion) => suggestion.text === text)).map((text) => ({ text }));
    await ctx.db.patch("bots", bot._id, { suggestions: [...open, ...closed] });
    return null;
  },
});

/** Puts a suggestion away: its owner used it or doesn't want it. */
export const closeSuggestion = mutation({
  args: { botId: v.id("bots"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { botId, text }) => {
    const identity = await verifyAuth(ctx);
    const { bot } = await getOwnedBot(ctx, botId, identity.subject);
    const all = bot.suggestions ?? [];
    if (!all.some((suggestion) => suggestion.text === text && !suggestion.closed)) return null;
    await ctx.db.patch("bots", bot._id, {
      suggestions: [
        ...all.filter((suggestion) => !suggestion.closed && suggestion.text !== text),
        ...[{ text, closed: true as const }, ...all.filter((suggestion) => suggestion.closed)].slice(0, CLOSED_SUGGESTIONS_KEPT),
      ],
    });
    return null;
  },
});

/**
 * Deletes a bot and stops its run. Its past runs stay, so a chain's limits still
 * count them. Server only, like the stops in `botRuns.ts`; returns what it stopped.
 */
export const remove = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), botId: v.string() },
  returns: stoppedRunsValidator,
  handler: async (ctx, { internalKey, ownerId, botId }) => {
    validateInternalKey(internalKey);
    const { bot } = await getOwnedBot(ctx, botId, ownerId);
    const stopped = await stopRunsOfBot(ctx, bot);
    await deleteEventsOfBot(ctx, bot._id);
    await ctx.db.delete("bots", bot._id);
    return stopped;
  },
});
