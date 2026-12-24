import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { botsEnabled } from "./botRuns";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import { scheduleAlert } from "./pushSubscriptions";
import schema, { chatWaitTargetValidator } from "./schema";
import { MAX_BOTS_PER_PROJECT } from "../src/features/bots/limits";
import { describeWait, MAX_WAIT_MINUTES, MAX_WAITS_PER_OWNER, type WaitTarget } from "../src/features/conversations/chat-waits";
import { lastPushedSha } from "../src/features/projects/utils/github-checks";

/**
 * "Tell me when": a chat's agent waits for something and reports once (ADR 0023).
 * The agent's tool calls `start`, the Inngest function `watch-for-chat` looks
 * and calls `end`, the chat shows `list`. No model runs while it waits or reports.
 */

const waitFields = schema.tables.chatWaits.validator;

const getSite = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db.query("hostedSites").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).unique();

/** The project's bots with a web address. */
async function botsWithAddress(ctx: QueryCtx, projectId: Id<"projects">) {
  if (!botsEnabled()) return [];
  const hooks = await ctx.db
    .query("botHooks")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .take(MAX_BOTS_PER_PROJECT);
  const bots = await Promise.all(hooks.map(({ botId }) => ctx.db.get("bots", botId)));
  return bots.filter((bot) => bot !== null).map(({ _id: botId, name: botName }) => ({ botId, botName }));
}

/** What an agent in this project can wait for; its tool is offered only when there is something. */
export const kinds = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.object({ publish: v.boolean(), githubChecks: v.boolean(), bots: v.array(v.string()) }),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    const project = await ctx.db.get("projects", projectId);
    return {
      publish: (await getSite(ctx, projectId)) !== null,
      githubChecks: project?.githubSync !== undefined,
      bots: (await botsWithAddress(ctx, projectId)).map(({ botName }) => botName),
    };
  },
});

/** The thing to wait for, from the project's own rows: the model only names the kind. Or why there is nothing. */
async function findTarget(
  ctx: QueryCtx, project: Doc<"projects">, kind: WaitTarget["kind"], bot: string,
): Promise<WaitTarget | string> {
  switch (kind) {
    case "publish": {
      const site = await getSite(ctx, project._id);
      if (!site) return "This project was never published.";
      if (site.state === "ready") return "Nothing is being published now. The last publish is ready.";
      if (site.state === "failed") return "Nothing is being published now. The last publish failed.";
      return { kind };
    }
    case "github_checks": {
      const { githubSync } = project;
      if (!githubSync) return "This project isn't linked to a GitHub repository.";
      return { kind, repo: githubSync.repo, sha: lastPushedSha(githubSync) };
    }
    case "bot_event": {
      const bots = await botsWithAddress(ctx, project._id);
      const found = bots.length === 1 && !bot ? bots : bots.filter(({ botName }) => botName === bot);
      if (found.length === 1) return { kind, ...found[0] };
      return bots.length ? `Name one of these bots: ${bots.map(({ botName }) => botName).join(", ")}.` : "No bot of this project has a web address.";
    }
  }
}

/** Starts a wait for the chat of a running reply. The same reply waits for one thing once, however often this is called. */
export const start = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    kind: v.union(v.literal("publish"), v.literal("github_checks"), v.literal("bot_event")),
    /** The bot's name, "" for none. */
    bot: v.string(),
    minutes: v.number(),
  },
  returns: v.union(
    v.object({ waitId: v.id("chatWaits"), until: v.number(), waitsFor: v.string() }),
    v.object({ refused: v.string() }),
  ),
  handler: async (ctx, { internalKey, messageId, kind, bot, minutes }) => {
    validateInternalKey(internalKey);
    if (!(minutes >= 1 && minutes <= MAX_WAIT_MINUTES)) return { refused: `minutes must be from 1 to ${MAX_WAIT_MINUTES}.` };
    const message = await ctx.db.get("messages", messageId);
    const project = message && (await ctx.db.get("projects", message.projectId));
    const chat = message && (await ctx.db.get("conversations", message.conversationId));
    if (!project || project.deletingAt !== undefined || !chat || chat.botId || message.status !== "processing") {
      return { refused: "This run can't wait for anything." };
    }

    const target = await findTarget(ctx, project, kind, bot.trim());
    if (typeof target === "string") return { refused: target };
    const waitsFor = describeWait(target);

    const waiting = await ctx.db
      .query("chatWaits")
      // One past its time is about to end, or its function died: it takes no place.
      .withIndex("by_ownerId_and_status_and_until", (q) =>
        q.eq("ownerId", project.ownerId).eq("status", "waiting").gt("until", Date.now()))
      .take(MAX_WAITS_PER_OWNER);
    const same = waiting.find((wait) => wait.messageId === messageId && describeWait(wait.target) === waitsFor);
    if (same) return { waitId: same._id, until: same.until, waitsFor };
    if (waiting.length === MAX_WAITS_PER_OWNER) {
      return { refused: `At most ${MAX_WAITS_PER_OWNER} waits can go on at a time. The user can stop one in its chat.` };
    }

    const until = Date.now() + Math.round(minutes) * 60_000;
    const waitId = await ctx.db.insert("chatWaits", {
      projectId: project._id, conversationId: chat._id, messageId, ownerId: project.ownerId, target, until, status: "waiting",
    });
    return { waitId, until, waitsFor };
  },
});

/** A wait that is still on, for the look at it; null once it is over. */
export const forLook = query({
  args: { internalKey: v.string(), waitId: v.id("chatWaits") },
  returns: v.union(v.null(), waitFields.pick("projectId", "ownerId", "until").extend({
    target: chatWaitTargetValidator, startedAt: v.number(),
    /** For "bot_event": one has come since. */
    eventCame: v.boolean(),
    /** For "bot_event": the bot or its web address was deleted, so none can come. */
    gone: v.boolean(),
  })),
  handler: async (ctx, { internalKey, waitId }) => {
    validateInternalKey(internalKey);
    const wait = await ctx.db.get("chatWaits", waitId);
    if (wait?.status !== "waiting") return null;
    const { projectId, ownerId, until, target, _creationTime: startedAt } = wait;
    const event = target.kind === "bot_event" && (await ctx.db
      .query("botEvents")
      .withIndex("by_botId", (q) => q.eq("botId", target.botId).gt("_creationTime", startedAt))
      .first());
    const gone = target.kind === "bot_event" && (await ctx.db
      .query("botHooks")
      .withIndex("by_botId", (q) => q.eq("botId", target.botId))
      .unique()) === null;
    return { projectId, ownerId, until, target, startedAt, eventCame: Boolean(event), gone };
  },
});

/** Reports, once, also to the owner's devices: only a wait that is still on can end. */
export const end = mutation({
  args: { internalKey: v.string(), waitId: v.id("chatWaits"), report: v.string(), url: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { internalKey, waitId, report, url }) => {
    validateInternalKey(internalKey);
    const wait = await ctx.db.get("chatWaits", waitId);
    if (wait?.status !== "waiting") return null;
    await ctx.db.patch("chatWaits", waitId, {
      status: "reported", report,
      // It becomes a link in the chat.
      ...(url?.startsWith("https://") ? { url } : {}),
    });
    await scheduleAlert(ctx, wait.projectId, "waitOver");
    return null;
  },
});

/** What the chat waits for, and reports nobody has closed yet. Nothing once the chat is deleted. */
export const list = query({
  args: { conversationId: v.id("conversations") },
  returns: v.array(waitFields.pick("until", "status", "report", "url").extend({ _id: v.id("chatWaits"), waitsFor: v.string() })),
  handler: async (ctx, { conversationId }) => {
    const identity = await verifyAuth(ctx);
    const chat = await ctx.db.get("conversations", conversationId);
    if (!chat) return [];
    await getOwnedProject(ctx, chat.projectId, identity.subject);
    const waits = await ctx.db
      .query("chatWaits")
      .withIndex("by_conversationId_and_closed", (q) => q.eq("conversationId", conversationId).eq("closed", undefined))
      .take(20);
    return waits.map(({ _id, until, status, report, url, target }) => ({ _id, until, status, report, url, waitsFor: describeWait(target) }));
  },
});

/** Stops a wait, or puts its report away. */
export const close = mutation({
  args: { waitId: v.id("chatWaits") },
  returns: v.null(),
  handler: async (ctx, { waitId }) => {
    const identity = await verifyAuth(ctx);
    const wait = await ctx.db.get("chatWaits", waitId);
    if (wait?.ownerId !== identity.subject) throw appError("NOT_FOUND", "Wait not found");
    await ctx.db.patch("chatWaits", waitId, { closed: true, ...(wait.status === "waiting" ? { status: "stopped" as const } : {}) });
    return null;
  },
});

/** What was reported in a chat, by the reply that waited: a later run reads it as part of that reply. */
export async function reportsOf(ctx: QueryCtx, conversationId: Id<"conversations">) {
  const waits = await ctx.db
    .query("chatWaits")
    .withIndex("by_conversationId_and_closed", (q) => q.eq("conversationId", conversationId))
    .order("desc")
    .take(20);
  const reports = new Map<Id<"messages">, string>();
  for (const { messageId, report, target } of waits) {
    if (report) reports.set(messageId, `${reports.get(messageId) ?? ""}\n\n(Waited for ${describeWait(target)}. Reported later: ${report})`);
  }
  return reports;
}
