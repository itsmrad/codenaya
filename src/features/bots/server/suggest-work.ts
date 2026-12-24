import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { MAX_SUGGESTIONS, SUGGESTION_MAX_LENGTH } from "../limits";

export const SUGGEST_WORK_TOOL = "suggestWork";

const parameters = z.object({
  suggestions: z.array(z.string()).describe(
    `At most ${MAX_SUGGESTIONS}, best first, each at most ${SUGGESTION_MAX_LENGTH} characters: what to do, where, and why now. Empty when nothing is worth it`,
  ),
});

/** Saves what the bot behind `messageId` suggests; its owner decides what comes of it. */
export const createSuggestWorkTool = ({ messageId }: { messageId: Id<"messages"> }) =>
  createTool({
    name: SUGGEST_WORK_TOOL,
    description: "Replace this bot's open suggestions to the project owner. It starts nothing: the owner reads them and decides.",
    parameters,
    handler: async (params, { step }) => {
      // The model's raw input: Convex would refuse it with an error that names every argument, the internal key too.
      const parsed = parameters.safeParse(params);
      if (!parsed.success) return `Error: suggestions: ${parsed.error.issues[0].message}`;
      if (!step) throw new Error("suggestWork runs only inside an Inngest function");
      const error = await step.run("save-bot-suggestions", () => {
        const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
        if (!internalKey) throw new Error("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
        return convex.mutation(api.bots.saveSuggestions, { internalKey, messageId, ...parsed.data });
      });
      return error ? `Error: ${error}` : "Saved. The owner sees them on the bots page.";
    },
  });
