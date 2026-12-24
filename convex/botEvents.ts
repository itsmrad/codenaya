import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { botsEnabled } from "./botRuns";
import { getOwnedBot } from "./bots";
import { validateInternalKey } from "./internalKey";
import schema, { botHookCheckValidator } from "./schema";
import { EVENTS_KEPT_PER_BOT, EVENTS_PER_MINUTE, RUN_ERROR_MAX_LENGTH, SAME_EVENT_MS } from "../src/features/bots/limits";

/**
 * Bots that start on an event (ADR 0017): a web address per bot and what came
 * in there. `POST /api/bot-events/:hookId` checks the sender and calls
 * `receive`; the Inngest function `start-bot-on-event` starts the bot.
 */

const MINUTE = 60_000;

/** The bot's address; at most one. */
const hookOf = (ctx: QueryCtx, botId: Id<"bots">) =>
  ctx.db
    .query("botHooks")
    .withIndex("by_botId", (q) => q.eq("botId", botId))
    .unique();

const newestEvents = (ctx: QueryCtx, botId: Id<"bots">) =>
  ctx.db
    .query("botEvents")
    .withIndex("by_botId", (q) => q.eq("botId", botId))
    .order("desc");

const refuse = (ctx: MutationCtx, event: Doc<"botEvents">, reason: string) =>
  ctx.db.patch("botEvents", event._id, { status: "refused", reason: reason.slice(0, RUN_ERROR_MAX_LENGTH) });

/** For a bot being deleted. Admission keeps the events few, so one transaction holds them. */
export async function deleteEventsOfBot(ctx: MutationCtx, botId: Id<"bots">) {
  const hook = await hookOf(ctx, botId);
  if (hook) await ctx.db.delete("botHooks", hook._id);
  for (const { _id } of await newestEvents(ctx, botId).take(EVENTS_KEPT_PER_BOT + 1)) await ctx.db.delete("botEvents", _id);
}

// ─── The owner ───

/** Creates the bot's address, or gives the one it has a new secret, so the old one stops working. Server only: it made the secret. */
export const setHook = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), botId: v.string(), check: botHookCheckValidator },
  returns: v.id("botHooks"),
  handler: async (ctx, { internalKey, ownerId, botId, check }) => {
    validateInternalKey(internalKey);
    const { bot } = await getOwnedBot(ctx, botId, ownerId);
    const hook = await hookOf(ctx, bot._id);
    if (!hook) {
      return await ctx.db.insert("botHooks", {
        botId: bot._id, projectId: bot.projectId, ownerId, check, secretAt: Date.now(),
      });
    }
    await ctx.db.patch("botHooks", hook._id, { check, secretAt: Date.now() });
    return hook._id;
  },
});

/** Takes the address away. What waited there starts nothing any more. */
export const removeHook = mutation({
  args: { botId: v.id("bots") },
  returns: v.null(),
  handler: async (ctx, { botId }) => {
    const identity = await verifyAuth(ctx);
    const { bot } = await getOwnedBot(ctx, botId, identity.subject);
    const hook = await hookOf(ctx, bot._id);
    if (hook) await ctx.db.delete("botHooks", hook._id);
    for (const event of await newestEvents(ctx, bot._id).take(EVENTS_KEPT_PER_BOT)) {
      if (event.status === "waiting") await refuse(ctx, event, "You removed this bot's web address.");
    }
    return null;
  },
});

/** The bot's address, never its secret, and what came in, newest first. */
export const view = query({
  args: { botId: v.id("bots") },
  returns: v.object({
    hook: v.union(v.null(), v.object({
      hookId: v.id("botHooks"), kind: v.union(v.literal("bearer"), v.literal("signature")), secretAt: v.number(),
    })),
    events: v.array(
      schema.tables.botEvents.validator.pick("body", "cut", "status", "reason").extend({
        _id: v.id("botEvents"), _creationTime: v.number(),
      }),
    ),
  }),
  handler: async (ctx, { botId }) => {
    const identity = await verifyAuth(ctx);
    const { bot } = await getOwnedBot(ctx, botId, identity.subject);
    const hook = await hookOf(ctx, bot._id);
    return {
      hook: hook && { hookId: hook._id, kind: hook.check.kind, secretAt: hook.secretAt },
      events: (await newestEvents(ctx, bot._id).take(EVENTS_KEPT_PER_BOT))
        .map(({ _id, _creationTime, body, cut, status, reason }) => ({ _id, _creationTime, body, cut, status, reason })),
    };
  },
});

// ─── The server ───

/** How to check a request to this address, or null when nothing may start there. */
export const checkOf = query({
  args: { internalKey: v.string(), hookId: v.string() },
  returns: v.union(v.null(), botHookCheckValidator),
  handler: async (ctx, { internalKey, hookId }) => {
    validateInternalKey(internalKey);
    if (!botsEnabled()) return null;
    const id = ctx.db.normalizeId("botHooks", hookId);
    return (id && (await ctx.db.get("botHooks", id)))?.check ?? null;
  },
});

/**
 * Stores an event whose sender was checked. In one transaction, so the same one
 * sent twice at once is stored once. `key` names it: the sender's id for it, or
 * its content, which counts as the same event only for `SAME_EVENT_MS`. One that
 * started nothing may be sent again, a minute later.
 */
export const receive = mutation({
  args: {
    internalKey: v.string(), hookId: v.string(), key: v.string(), hasId: v.boolean(), body: v.string(), cut: v.boolean(),
  },
  returns: v.union(
    v.object({ state: v.literal("waiting"), eventId: v.id("botEvents") }),
    v.object({ state: v.union(v.literal("known"), v.literal("limited"), v.literal("gone")) }),
  ),
  handler: async (ctx, { internalKey, key, hasId, body, cut, ...args }) => {
    validateInternalKey(internalKey);
    const id = ctx.db.normalizeId("botHooks", args.hookId);
    const hook = id && (await ctx.db.get("botHooks", id));
    if (!hook) return { state: "gone" as const };
    const { botId, projectId, ownerId } = hook;

    const now = Date.now();
    const same = await ctx.db
      .query("botEvents")
      .withIndex("by_botId_and_key", (q) => q.eq("botId", botId).eq("key", key))
      .order("desc")
      .first();
    const again = same?.status === "refused" && now - same._creationTime >= MINUTE;
    if (same && !again && (hasId || now - same._creationTime < SAME_EVENT_MS)) {
      // Sent again because our answer was lost: the caller may have died before it told Inngest.
      return same.status === "waiting" ? { state: "waiting" as const, eventId: same._id } : { state: "known" as const };
    }

    const recent = await ctx.db
      .query("botEvents")
      .withIndex("by_botId", (q) => q.eq("botId", botId).gt("_creationTime", now - MINUTE))
      .take(EVENTS_PER_MINUTE);
    if (recent.length === EVENTS_PER_MINUTE) return { state: "limited" as const };

    if (again) await ctx.db.delete("botEvents", same._id);
    const eventId = await ctx.db.insert("botEvents", {
      botId, projectId, ownerId, key, hasId, body, ...(cut ? { cut: true as const } : {}), status: "waiting",
    });
    // One over at most: every insert takes the oldest away.
    const rows = await newestEvents(ctx, botId).take(EVENTS_KEPT_PER_BOT + 1);
    if (rows.length > EVENTS_KEPT_PER_BOT) await ctx.db.delete("botEvents", rows[EVENTS_KEPT_PER_BOT]._id);
    return { state: "waiting" as const, eventId };
  },
});

/** What to start for an event, or null when it is over: started, refused, or its bot is gone. */
export const toStart = query({
  args: { internalKey: v.string(), eventId: v.id("botEvents") },
  returns: v.union(v.null(), v.object({
    botId: v.id("bots"), ownerId: v.string(), message: v.string(),
    /** An event with an id starts one run however long ago it came; one without is known by its row. */
    dedupeKey: v.string(),
  })),
  handler: async (ctx, { internalKey, eventId }) => {
    validateInternalKey(internalKey);
    const event = await ctx.db.get("botEvents", eventId);
    if (event?.status !== "waiting") return null;
    const { botId, ownerId, body, cut, hasId, key } = event;
    return {
      botId, ownerId,
      message: cut ? `${body}\n[The rest was left out.]` : body,
      dedupeKey: `event:${hasId ? key : eventId}`,
    };
  },
});

/** How an event ended. The first answer stands. */
export const finish = mutation({
  args: { internalKey: v.string(), eventId: v.id("botEvents"), refused: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { internalKey, eventId, refused }) => {
    validateInternalKey(internalKey);
    const event = await ctx.db.get("botEvents", eventId);
    if (event?.status !== "waiting") return null;
    if (refused === undefined) await ctx.db.patch("botEvents", eventId, { status: "started" });
    else await refuse(ctx, event, refused);
    return null;
  },
});
