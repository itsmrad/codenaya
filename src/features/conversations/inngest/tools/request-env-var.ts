import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import type { createInferenceGate } from "@/features/ai-providers/server/inference-gate";
import { publicNameLooksSecret } from "@/features/integrations/credential-guard";
import { MAX_ENV_KEY_LENGTH, isValidEnvKey } from "@/features/integrations/env-keys";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ENV_VAR_SAVED, ENV_VAR_SKIPPED } from "../../run-questions";
import { createWaitForAnswer } from "../../server/wait-for-answer";
import { MAX_RUN_INNGEST_STEPS } from "../constants";

/** Each request can hold the run for as long as a question waits. */
export const MAX_ENV_VAR_REQUESTS = 5;

const TELL_USER = "Finish what works without it, and tell the user the exact name, what it is for, and to add it in the Environment Variables panel.";

const paramsSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(MAX_ENV_KEY_LENGTH, "name is too long"),
  reason: z.string().trim().min(1, "reason is required"),
});

/**
 * Agent tool: asks the run's owner for an environment variable and waits.
 *
 * The value never comes near the run. The owner's browser saves it the way the
 * Environment Variables panel does, and the answer that comes back is only
 * "saved" or "skip" (`convex/runQuestions.ts` checks that it really is saved).
 *
 * Make one per execution of the function body: what was asked is rebuilt on
 * every replay, as the tool calls run again in order.
 */
export const createRequestEnvVarTool = ({ projectId, messageId, internalKey, gate, askedBefore = [] }: {
  projectId: Id<"projects">;
  messageId: Id<"messages">;
  internalKey: string;
  gate: Pick<ReturnType<typeof createInferenceGate>, "steps" | "addSteps">;
  /** Names that earlier rounds of the run's goal asked for. */
  askedBefore?: string[];
}) => {
  const waitForAnswer = createWaitForAnswer({ internalKey, messageId });
  const asked = new Set<string>();
  let nobodyThere = false;

  return createTool({
    name: "requestEnvVar",
    description:
      "Ask the user for an environment variable the app needs, such as an API key, and wait up to 15 minutes. " +
      "They type the value into a private card; you never see it, only whether it is saved. " +
      "Call it once per variable, after the code that reads it is written, and only for what the app needs now. " +
      "Not for a variable that is already set, or that an integration tool can give you.",
    parameters: z.object({
      name: z.string().describe("The exact name the code reads, e.g. STRIPE_SECRET_KEY. Never a secret under a browser-exposed prefix (NEXT_PUBLIC_, VITE_, PUBLIC_ ...)."),
      reason: z.string().describe("One or two plain sentences for a beginner: what the app needs it for, and where to get it."),
    }),
    handler: async (params, { step }) => {
      const parsed = paramsSchema.safeParse(params);
      if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
      const { name, reason } = parsed.data;
      if (!isValidEnvKey(name)) {
        return `Error: "${name}" is not a valid environment variable name. Use letters, digits and underscores, starting with a letter or underscore.`;
      }
      if (publicNameLooksSecret(name)) {
        return `Error: ${name} would be published in the browser bundle. Use a name without a public prefix and read it only from server code.`;
      }
      if (nobodyThere) return `Not asked: the user did not answer the last request. ${TELL_USER}`;
      if (asked.has(name)) return `Not asked: you already asked for ${name} in this run. ${TELL_USER}`;
      if (asked.size >= MAX_ENV_VAR_REQUESTS || gate.steps() >= MAX_RUN_INNGEST_STEPS) {
        return `Not asked: this run can't ask for more variables. ${TELL_USER}`;
      }
      if (!step) return `Not asked: the user could not be reached. ${TELL_USER}`;

      // In a step: a replay after the answer would find the variable and skip the wait. Only a yes or no leaves it.
      const isSet = await step.run(`check-env-var-${name}`, async () => {
        const rows = await convex.query(api.system.getEnvVarsForSandbox, { internalKey, projectId });
        return rows.some(({ key }) => key === name);
      });
      if (isSet) return `${name} is already set in this project. If its value is wrong, tell the user to change it in the Environment Variables panel.`;
      if (askedBefore.includes(name)) return `Not asked: an earlier round of this goal already asked for ${name}. ${TELL_USER}`;

      asked.add(name);
      const outcome = await waitForAnswer(step, {
        question: `The app needs a value for ${name}`,
        detail: reason,
        // Also shown where there is no private card, such as on the phone.
        options: [{ id: ENV_VAR_SAVED, label: "I've added it" }, { id: ENV_VAR_SKIPPED, label: "Not now" }],
        envVarName: name,
      });
      gate.addSteps(outcome.skippedSleeps);

      if (outcome.state !== "answered") {
        nobodyThere = true;
        return `The user did not answer, so ${name} is not set. That is not a no. ${TELL_USER}`;
      }
      return outcome.optionId === ENV_VAR_SAVED
        ? `${name} is set in this project now. Read it by name; you can't see its value.`
        : `The user chose not to add ${name} now. Don't ask for it again. ${TELL_USER}`;
    },
  });
};
