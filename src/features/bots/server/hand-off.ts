import { createTool } from "@inngest/agent-kit";
import type { GetStepTools } from "inngest";
import { z } from "zod";

import type { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { HANDOFF_BRIEF_MAX_LENGTH } from "../limits";
import { HANDOFF_ENDS } from "../refusals";
import { type BotStart, startBotRun } from "./start-bot-run";

export const HAND_OFF_TOOL = "handOff";

/** One bot handing work to another (ADR 0017). `args.messageId` is the reply of the run that hands on. */
interface HandoffArgs {
  internalKey: string;
  messageId: Id<"messages">;
}

const parameters = z.object({
  botId: z.string().describe("The botId of the bot to hand work to"),
  brief: z.string().describe(
    `What the bot needs to know: what you did, which files, what is left. At most ${HANDOFF_BRIEF_MAX_LENGTH} characters`,
  ),
});

/** Only records the request: the next bot starts after this run has completed, if every limit allows it then. */
export const createHandOffTool = ({ bots, ...args }: HandoffArgs & { bots: readonly { botId: string; name: string }[] }) =>
  createTool({
    name: HAND_OFF_TOOL,
    description:
      "Hand work to another bot. It starts after this run has completed, not now, and you never see its result. " +
      "One call per run, so finish your own work first. The bots, by botId:\n" +
      bots.map(({ botId, name }) => `- ${botId}: ${name}`).join("\n"),
    parameters,
    handler: async (params, { step }) => {
      // The model's raw input: Convex would refuse it with an error that names every argument, the internal key too.
      const parsed = parameters.safeParse(params);
      if (!parsed.success) {
        const [{ path, message }] = parsed.error.issues;
        return `Error: ${path.join(".")}: ${message}`;
      }
      if (!step) throw new Error("handOff runs only inside an Inngest function");
      const error = await step.run("hand-off", () => convex.mutation(api.botHandoffs.request, { ...args, ...parsed.data }));
      return error
        ? `Error: ${error}`
        : "Recorded. The bot starts after this run completes, unless a limit or its owner's settings prevent it then. Now finish your run.";
    },
  });

/**
 * Starts the bot a completed run handed work to; null when nothing is handed on. The dedupe key
 * is that run, so doing it again goes on with the same start. Whatever refuses it is stored on
 * the run that handed on.
 */
export async function runHandoff(args: HandoffArgs): Promise<BotStart | null> {
  const refuse = (reason: string) => convex.mutation(api.botHandoffs.refuse, { ...args, reason });
  const handoff = await convex.query(api.botHandoffs.toStart, args);
  if (!handoff) return null;
  const { botName, brief, ...run } = handoff;
  try {
    const start = await startBotRun({
      internalKey: args.internalKey, ...run, dedupeKey: `handoff:${run.parentRunId}`, trigger: "handoff",
      message: `Handed over by the bot "${botName}":\n${brief}`,
    });
    if (!start.started) await refuse(start.error);
    return start;
  } catch (error) {
    if (getAppError(error)?.code !== "NOT_FOUND") throw error;
    await refuse(HANDOFF_ENDS.deleted);
    return { started: false, code: "NOT_FOUND", error: HANDOFF_ENDS.deleted, status: 404 };
  }
}

/** `runHandoff` for the bot's own hand-off, which is never queued or tried again later. */
export async function startHandoff({ step, ...args }: HandoffArgs & { step: GetStepTools<typeof inngest> }) {
  try {
    await step.run("start-handoff", async () => {
      const start = await runHandoff(args);
      return start && (start.started ? { runId: start.runId } : { refused: start.code });
    });
  } catch (error) {
    // Out of retries. If this fails too, the hand-off expires by itself.
    console.error("[bots] a hand-off failed to start", { messageId: args.messageId }, error);
    await step.run("handoff-not-started", () =>
      convex.mutation(api.botHandoffs.refuse, { ...args, reason: HANDOFF_ENDS.unstarted }));
  }
}
