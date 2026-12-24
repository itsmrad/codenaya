import { v } from "convex/values";

import { query } from "./_generated/server";
import { handoffTargets } from "./botHandoffs";
import { runOfMessage } from "./botRunEnd";
import { botsEnabled, runningInProject } from "./botRuns";
import { validateInternalKey } from "./internalKey";
import schema, { botFieldsValidator } from "./schema";
import { READ_TOOLS, SAVE_NOTES_TOOL } from "../src/features/bots/limits";
import { BOT_REFUSALS } from "../src/features/bots/refusals";

/** What the agent engine reads about bots (ADR 0017). The run rows are written in `botRuns.ts`. */

const { name, instructions, toolNames, skillKeys, connectionIds } = botFieldsValidator.fields;
/** The run's credit limit, as admitted: a later edit of the bot doesn't change it. */
const { reservedCredits } = schema.tables.botRuns.validator.fields;

/**
 * What the run behind `messageId`, in a bot's conversation, may do, from the
 * bot as it is now. Anything that doesn't add up refuses the run. A refusal has
 * no `reason` when the message is over, so there is nothing left to write to it.
 */
export const getForRun = query({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    conversationId: v.id("conversations"),
    projectId: v.id("projects"),
  },
  returns: v.union(
    v.object({
      allowed: v.literal(true),
      policy: v.object({
        name, instructions, toolNames, skillKeys, connectionIds, reservedCredits,
        /** The bots it may hand work to; unset when there are none. */
        handoffBots: v.optional(v.array(v.object({ botId: v.id("bots"), name }))),
        /** For a bot that keeps notes: those of its earlier runs, and the message its save goes by. */
        memory: v.optional(v.object({ messageId: v.id("messages"), notes: v.string() })),
        /** In a pipeline: what the owner wants from this stage. */
        stageTask: schema.tables.botRuns.validator.fields.stageTask,
        /** A trial: it only has the picked tools that read files. */
        trial: v.optional(v.literal(true)),
        /** A look around: it only reads files and suggests. With the message its save goes by, and what was suggested before. */
        suggest: v.optional(v.object({ messageId: v.id("messages"), open: v.array(v.string()), closed: v.array(v.string()) })),
      }),
    }),
    v.object({ allowed: v.literal(false), reason: v.optional(v.string()) }),
  ),
  handler: async (ctx, { internalKey, messageId, conversationId, projectId }) => {
    validateInternalKey(internalKey);
    const refused = (reason?: string) => ({ allowed: false as const, reason });

    const message = await ctx.db.get("messages", messageId);
    if (message?.status !== "processing") return refused();
    const conversation = await ctx.db.get("conversations", conversationId);
    const run = await runOfMessage(ctx, messageId);
    if (run?.status === "stopped") return refused("This run was stopped.");
    const bot = run && (await ctx.db.get("bots", run.botId));
    if (
      !bot || !conversation || run.status !== "running" || conversation.botId !== bot._id ||
      message.conversationId !== conversationId || message.projectId !== projectId ||
      run.projectId !== projectId || bot.projectId !== projectId
    ) {
      return refused("This message doesn't belong to a running bot, so nothing was done.");
    }
    if (!botsEnabled()) return refused(BOT_REFUSALS.bots_off);
    if (!bot.enabled) return refused(BOT_REFUSALS.bot_disabled);
    if (message.mode === "swarm") return refused("Bots can't run as a swarm.");

    const targets = await handoffTargets(ctx, run, bot);
    const { trial, suggests } = run;
    const readsOnly = trial || suggests;
    const suggested = (closed: boolean) => (bot.suggestions ?? []).filter((one) => (one.closed ?? false) === closed).map(({ text }) => text);
    return {
      allowed: true as const,
      policy: {
        name: bot.name,
        instructions: bot.instructions,
        // Looking around takes the tools that read, ticked or not: its owner asked for that.
        toolNames: suggests ? [...READ_TOOLS] : trial ? bot.toolNames.filter((tool) => READ_TOOLS.includes(tool)) : bot.toolNames,
        skillKeys: bot.skillKeys,
        // Nobody can say of a connected service's tool that it only reads.
        connectionIds: readsOnly ? [] : bot.connectionIds,
        reservedCredits: run.reservedCredits,
        ...(targets.length ? { handoffBots: targets.map((target) => ({ botId: target._id, name: target.name })) } : {}),
        ...(!readsOnly && bot.toolNames.includes(SAVE_NOTES_TOOL) ? { memory: { messageId, notes: bot.notes ?? "" } } : {}),
        ...(run.stageTask ? { stageTask: run.stageTask } : {}),
        ...(trial ? { trial } : {}),
        ...(suggests ? { suggest: { messageId, open: suggested(false), closed: suggested(true) } } : {}),
      },
    };
  },
});

/** The project's bot runs that are still going. */
export const listRunning = query({
  args: { internalKey: v.string(), projectId: v.id("projects") },
  returns: v.array(v.id("botRuns")),
  handler: async (ctx, { internalKey, projectId }) => {
    validateInternalKey(internalKey);
    return (await runningInProject(ctx, projectId)).map((run) => run._id);
  },
});
