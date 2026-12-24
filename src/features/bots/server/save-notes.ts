import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { BOT_NOTES_MAX_LENGTH, SAVE_NOTES_TOOL } from "../limits";

const parameters = z.object({
  notes: z.string().describe(`All notes for the next run, at most ${BOT_NOTES_MAX_LENGTH} characters. Empty deletes them`),
});

/** Saves the notes of the bot whose run is behind `messageId`; the model can name no other bot. */
export const createSaveNotesTool = ({ messageId }: { messageId: Id<"messages"> }) =>
  createTool({
    name: SAVE_NOTES_TOOL,
    description: "Replace the notes this bot keeps for its next run. Only this bot's runs and its owner see them.",
    parameters,
    handler: async (params, { step }) => {
      // The model's raw input: Convex would refuse it with an error that names every argument, the internal key too.
      const parsed = parameters.safeParse(params);
      if (!parsed.success) return `Error: notes: ${parsed.error.issues[0].message}`;
      if (!step) throw new Error("saveNotes runs only inside an Inngest function");
      const error = await step.run("save-bot-notes", () => {
        const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
        if (!internalKey) throw new Error("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
        return convex.mutation(api.bots.saveNotes, { internalKey, messageId, ...parsed.data });
      });
      return error ? `Error: ${error}` : "Saved for the next run.";
    },
  });
