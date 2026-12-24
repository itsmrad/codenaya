import { NonRetriableError } from "inngest";

import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { startBotRun } from "../server/start-bot-run";

/** Other work or an import is going: it may be over soon, so the event waits. Any other refusal ends it. */
const WAITS_FOR = new Set(["project_busy", "project_importing", "owner_busy"]);
/** Before each further try. Asleep it costs nothing; after an hour the news is old. */
const WAITS = ["1m", "4m", "10m", "15m", "30m"];

/**
 * Starts a bot because of an event that came in at its web address (ADR 0017),
 * through `startBotRun` like a click on Run, so every limit and stop applies.
 * The event's text goes to the model as data (`policyRequest`).
 */
export const startBotOnEvent = inngest.createFunction(
  { id: "start-bot-on-event", triggers: [{ event: "bot/event-received" }] },
  async ({ event, step }) => {
    const { eventId } = event.data as { eventId: Id<"botEvents"> };
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not set");
    const args = { internalKey, eventId };

    try {
      for (let tries = 0; ; tries += 1) {
        const last = tries === WAITS.length;
        const waits = await step.run(`start-${tries}`, async () => {
          const due = await convex.query(api.botEvents.toStart, args);
          if (!due) return false;
          try {
            const start = await startBotRun({ internalKey, ...due, trigger: "event" });
            if (!start.started && WAITS_FOR.has(start.code) && !last) return true;
            await convex.mutation(api.botEvents.finish, { ...args, ...(start.started ? {} : { refused: start.error }) });
          } catch (error) {
            // Deleted since: its events are gone too.
            if (getAppError(error)?.code !== "NOT_FOUND") throw error;
          }
          return false;
        });
        if (!waits) return;
        await step.sleep(`wait-${tries}`, WAITS[tries]);
      }
    } catch (error) {
      // Out of retries.
      console.error("[bots] an event failed to start its bot", { eventId }, error);
      await step.run("event-not-started", () =>
        convex.mutation(api.botEvents.finish, { ...args, refused: "Codenaya couldn't start the bot." }));
    }
  },
);
