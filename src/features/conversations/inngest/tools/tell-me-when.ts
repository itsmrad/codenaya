import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { DEFAULT_WAIT_MINUTES, MAX_WAIT_MINUTES } from "../../chat-waits";

/** What there is to wait for, as `chatWaits.kinds` returns it. */
export interface WaitKinds {
  publish: boolean;
  githubChecks: boolean;
  bots: string[];
}

const parameters = z.object({
  what: z.enum(["publish", "github_checks", "bot_event"]),
  bot: z.string().describe('For bot_event the bot\'s name, otherwise ""'),
  minutes: z.number().describe(`How long to wait at most, up to ${MAX_WAIT_MINUTES}. ${DEFAULT_WAIT_MINUTES} unless the user says otherwise`),
});

/** Promises the user a report. The run ends as usual; `watch-for-chat` waits and reports in this chat. */
export const createTellMeWhenTool = ({ internalKey, messageId, kinds }: {
  internalKey: string; messageId: Id<"messages">; kinds: WaitKinds;
}) =>
  createTool({
    name: "tellMeWhen",
    description:
      "Only when the user asks to be told once something is done. It waits after this run has ended and reports once in this chat, " +
      "free of charge. You don't see the report until the user writes again, so finish your reply and never wait or poll yourself. It can wait for:\n" +
      [
        kinds.publish && "- publish: the site that is being published now to be online",
        kinds.githubChecks && "- github_checks: GitHub's checks of the last commit sent there",
        kinds.bots.length > 0 && `- bot_event: something to come in at the web address of a bot (${kinds.bots.join(", ")})`,
      ].filter(Boolean).join("\n"),
    parameters,
    handler: async (params, { step }) => {
      // The model's raw input: Convex would refuse it with an error that names every argument, the internal key too.
      const parsed = parameters.safeParse(params);
      if (!parsed.success) {
        const [{ path, message }] = parsed.error.issues;
        return `Error: ${path.join(".")}: ${message}`;
      }
      if (!step) throw new Error("tellMeWhen runs only inside an Inngest function");
      const { what: kind, bot, minutes } = parsed.data;
      return await step.run("tell-me-when", async () => {
        const wait = await convex.mutation(api.chatWaits.start, { internalKey, messageId, kind, bot, minutes });
        if ("refused" in wait) return `Error: ${wait.refused}`;
        // The fixed id: a repeated step starts one watch.
        await inngest.send({ name: "chat/wait-started", id: `chat-wait-${wait.waitId}`, data: { waitId: wait.waitId } });
        return `Waiting for ${wait.waitsFor}, for at most ${Math.round(minutes)} minutes. The report will appear in this chat. Now finish your reply.`;
      });
    },
  });
