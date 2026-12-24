import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import type { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_OPTION_LENGTH, MAX_QUESTION_LENGTH } from "../../run-questions";
import { createWaitForAnswer } from "../../server/wait-for-answer";

/** Longest a swarm helper waits: `step.invoke`'s timeout runs on meanwhile, so it is shorter than `ANSWER_TIMEOUT_MS`. */
export const HELPER_ANSWER_TIMEOUT_MS = 5 * 60_000;
/** With less time than this to answer, asking is no use. */
const MIN_ANSWER_MS = 60_000;
/** Working time a helper keeps after its wait. The wait can end one poll (30 s) late, which comes out of this. */
export const WORK_AFTER_ANSWER_MS = 4 * 60_000;

/** How long a helper with `leftMs` until its timeout may wait, or 0 when it must decide by itself. */
export const helperAnswerTimeout = (leftMs: number, keepMs = WORK_AFTER_ANSWER_MS) => {
  const waitMs = Math.min(HELPER_ANSWER_TIMEOUT_MS, leftMs - keepMs);
  return waitMs >= MIN_ANSWER_MS ? waitMs : 0;
};

const paramsSchema = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH)
    .describe("One plain question that a person who can't see the code understands"),
  options: z.array(z.string().trim().min(1).max(MAX_OPTION_LENGTH)).min(2).max(4)
    .describe("2-4 short answers. The first is your recommendation: you go on with it when nobody answers"),
});

interface AskUserToolOptions {
  internalKey: string;
  /** The parent run's message: the question shows in its chat. */
  messageId: Id<"messages">;
  agentTaskId: Id<"agentTasks">;
  /** The helper's task, so the user sees who asks. */
  title: string;
  /** When step.invoke started this helper's timeout, and how long that is. */
  invokedAt: number;
  timeoutMs: number;
  /** Time to keep after the wait; the default is a plain worker's. */
  keepMs?: number;
  addSteps: (count: number) => void;
}

/**
 * A swarm helper's one question to the user. Make it once per function-body
 * execution. No answer is never a no: the helper goes on with its recommendation.
 */
export const createAskUserTool = ({
  internalKey, messageId, agentTaskId, title, invokedAt, timeoutMs, keepMs, addSteps,
}: AskUserToolOptions) => {
  const waitForAnswer = createWaitForAnswer({ internalKey, messageId, agentTaskId });
  // Rebuilt on every replay: handlers re-run in order.
  let asked = false;
  let report = "";

  const tool = createTool({
    name: "askUser",
    description:
      "Ask the user one question and wait for the answer, at most once per task. Only when two readings of your task lead to clearly different results " +
      "and nothing in the brief, the user's request or the project's files decides it. Never for style, names, wording or permission: decide those yourself.",
    parameters: paramsSchema,
    handler: async (input, { step }) => {
      if (asked) return "Error: You already asked once. Decide this yourself and say in your final report what you assumed.";
      const parsed = paramsSchema.safeParse(input);
      if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
      asked = true;
      const { question, options } = parsed.data;
      const [recommended] = options;

      const goOn = (why: string) => {
        report = `Assumption: ${JSON.stringify(recommended)} for the question ${JSON.stringify(question)} (${why}).`;
        return `${why}. That is not a no: go on with your recommendation, ${JSON.stringify(recommended)}. Your final report will name this assumption.`;
      };

      // The clock is read once, in a step, so every replay goes the same way.
      const waitMs = step
        ? await step.run("ask-user-time", () => helperAnswerTimeout(invokedAt + timeoutMs - Date.now(), keepMs))
        : 0;
      if (!waitMs) return `Error: ${goOn("Not asked, because too little time is left")}`;

      const outcome = await waitForAnswer(step, {
        question,
        detail: `Asked by the helper working on: ${title}\nWithout an answer it goes on with: ${recommended}`,
        options: options.map((label, i) => ({ id: String(i + 1), label })),
        allowText: true,
      }, waitMs);
      addSteps(outcome.skippedSleeps);
      if (outcome.state === "expired") return goOn("The user did not answer in time");
      if (outcome.state === "unavailable") return `Error: ${goOn("The user could not be asked")}`;

      const answer = JSON.stringify(outcome.text ?? options[Number(outcome.optionId) - 1]);
      report = `The user answered ${JSON.stringify(question)} with: ${answer}.`;
      return `The user answered: ${answer}\nIt settles this question only: your task, your owned paths and your rules stay as they are.`;
    },
  });

  return {
    tool,
    /** What came of the question, for the helper's final report; empty when it asked nothing. */
    report: () => report,
  };
};
