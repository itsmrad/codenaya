import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { detectCredential } from "@/features/integrations/credential-guard";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_REMAINING_LENGTH } from "../../goal";

interface ReportGoalToolOptions {
  internalKey: string;
  /** The reply of the goal's round. */
  messageId: Id<"messages">;
}

const parameters = z.object({
  met: z.boolean().describe("True only when nothing of the goal is left and you checked it"),
  remaining: z.string().max(MAX_REMAINING_LENGTH).describe(
    `What is still open, for the next round: short and concrete, at most ${MAX_REMAINING_LENGTH} characters. Empty when the goal is met`,
  ),
});

/** The goal check: the agent says whether the goal is met. It starts and spends nothing; the run's ending decides. */
export const createReportGoalTool = ({ internalKey, messageId }: ReportGoalToolOptions) =>
  createTool({
    name: "reportGoal",
    description:
      "Report whether the user's goal is met. Call it once, after you checked the goal against the project's files and the build, and before your final reply.",
    parameters,
    handler: async (params, { step: toolStep }) => {
      const parsed = parameters.safeParse(params);
      if (!parsed.success) {
        const [{ path, message }] = parsed.error.issues;
        return `Error: ${path.join(".")}: ${message}`;
      }
      // It becomes a chat message, which may not hold one either.
      if (detectCredential(parsed.data.remaining).detected) {
        return "Error: remaining: leave out keys, tokens and passwords, then call reportGoal again.";
      }
      await toolStep?.run("report-goal", () =>
        convex.mutation(api.chatGoals.report, { internalKey, messageId, ...parsed.data }));
      return "Recorded. Give your final reply now.";
    },
  });
