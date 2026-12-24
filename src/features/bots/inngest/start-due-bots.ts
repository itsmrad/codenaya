import { NonRetriableError } from "inngest";

import { INSUFFICIENT_CREDITS_CODE } from "@/features/billing/credits";
import { MODEL_LIMIT_CODE } from "@/features/billing/model-spend";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import { BOT_REFUSALS } from "../refusals";
import { startBotRun } from "../server/start-bot-run";

/**
 * Refusals that pass by themselves, so the schedule goes on. Any other one is
 * about the bot, such as its key, model or limits: it would come back at every
 * due time until its owner does something, so it switches the schedule off.
 * The plan passes too: a paying account reads as Free until its renewal is booked.
 */
const PASSING = new Set([
  ...Object.keys(BOT_REFUSALS), INSUFFICIENT_CREDITS_CODE, MODEL_LIMIT_CODE, "ai_not_configured", "account_on_hold",
  "plan_model_unavailable",
]);
/** These pass for a bot on Auto only, whose model depends on the moment. */
const PASSING_ON_AUTO = new Set(["bot_limit_too_low", "model_pricing_unavailable"]);
/** The run's own row says how these ended, and counted them (`finishRun`). */
const RECORDED = new Set(["run_ended", "dispatch_failed"]);

function requireInternalKey() {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not set");
  return internalKey;
}

/**
 * Starts the bots whose schedule is due (ADR 0017), like a click on Run would.
 * One tick for all bots, one step at a time, so it never takes more than one of
 * the plan's concurrent steps from agent runs. Every 5 minutes and not every
 * minute: each tick is a Convex call and an Inngest run, due bots or not.
 *
 * Each start is a step of its own, retried with the same key, so it has one run.
 */
export const startDueBots = inngest.createFunction(
  { id: "start-due-bots", triggers: [{ cron: "*/5 * * * *" }], concurrency: { limit: 1 } },
  async ({ step }) => {
    const claimed = await step.run("claim-due-bots", () =>
      convex.mutation(api.botSchedules.claimDue, { internalKey: requireInternalKey() }));

    const recordSkip = (bot: (typeof claimed)[number], reason: string, switchOff: boolean) =>
      convex.mutation(api.botSchedules.recordSkip, {
        internalKey: requireInternalKey(), botId: bot.botId, dueAt: bot.dueAt, reason, switchOff,
      });

    // Settled, so one bot that can't start doesn't keep the others from it.
    await Promise.allSettled(claimed.map(async (bot) => {
      const { botId, ownerId, dueAt } = bot;
      try {
        await step.run(`start-${botId}`, async () => {
          const start = await startBotRun({
            internalKey: requireInternalKey(), botId, ownerId, dedupeKey: `schedule:${dueAt}`, trigger: "schedule",
          });
          if (start.started) return { runId: start.runId };
          const passes = PASSING.has(start.code) || (start.auto && PASSING_ON_AUTO.has(start.code));
          if (!RECORDED.has(start.code)) await recordSkip(bot, start.error, !passes);
          return { refused: start.code };
        });
      } catch (error) {
        // Out of retries, or the bot was deleted since it was claimed.
        console.error("[bots] a scheduled start failed", { botId, dueAt }, error);
        await step.run(`skip-${botId}`, () => recordSkip(bot, "Codenaya couldn't start it.", false));
      }
    }));
  },
);
