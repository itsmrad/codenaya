import { convex } from "@/lib/convex-client";
import { toStepRunner } from "@/features/integrations/adapters/agentkit";
import { APPROVAL_TIMEOUT_MS, requestApproval, type ApprovalTransport } from "@/features/integrations/server/mcp/approval";
import { createInvocationTracker, type McpStepRunner } from "@/features/integrations/server/mcp/invocation";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { MAX_QUESTION_DETAIL_LENGTH, MAX_QUESTION_LENGTH } from "../run-questions";

/** How long a question waits for its answer. */
export const ANSWER_TIMEOUT_MS = APPROVAL_TIMEOUT_MS;

export interface RunQuestion {
  /** Cut at `MAX_QUESTION_LENGTH`. */
  question: string;
  /** What it is about, such as the files to delete: shown as plain text, cut at `MAX_QUESTION_DETAIL_LENGTH`. Never a secret. */
  detail?: string;
  /** Each id once; the answer names one. May be empty when `allowText` is set. */
  options: { id: string; label: string }[];
  /** The owner may answer in their own words instead. */
  allowText?: boolean;
  /** Asks for this environment variable: the owner saves its value with the project's others, and only which option they chose comes back. */
  envVarName?: string;
}

/**
 * How a question ended. Only "answered" is the user's word: the other two never
 * mean that they said no.
 * - "expired": nobody answered in time.
 * - "unavailable": it could not be asked, its answer could not be read, or the run ended first.
 */
type Ending = { state: "answered"; optionId?: string; text?: string } | { state: "expired" | "unavailable" };

export type QuestionOutcome = Ending & {
  /** Durable sleeps this execution did not repeat, for the run's step count: `gate.addSteps(skippedSleeps)`. */
  skippedSleeps: number;
};

const clip = (text: string, max: number) =>
  // Convex refuses half an emoji, which a cut can leave.
  (text.length > max ? `${text.slice(0, max - 1)}…` : text).toWellFormed();

/**
 * Asks the run's owner a question and waits for the answer, without holding a
 * request open. Make one per function-body execution and use it for every
 * question of the run: it numbers equal questions, so each has its own steps.
 *
 * `step` is the workflow's step tooling, as AgentKit passes it to a tool handler.
 */
export function createWaitForAnswer({ internalKey, messageId, agentTaskId }: {
  internalKey: string;
  messageId: Id<"messages">;
  /** The swarm helper that asks. Its question ends with its task, and is its own even when another asks the same words. */
  agentTaskId?: Id<"agentTasks">;
}) {
  const tracker = createInvocationTracker();

  return async (
    step: unknown,
    { question, detail, options, allowText, envVarName }: RunQuestion,
    timeoutMs = ANSWER_TIMEOUT_MS,
  ): Promise<QuestionOutcome> => {
    const { invocationId } = tracker.next("question", { question, detail, options, allowText, agentTaskId });
    const runner = toStepRunner(step);
    // Without durable steps the wait would hold one request open for minutes.
    if (!runner) return { state: "unavailable", skippedSleeps: 0 };

    // Its own prefix: the approvals of the same run use `mcp:`.
    const scoped: McpStepRunner = {
      run: (id, fn) => runner.run(`ask:${invocationId}:${id}`, fn),
      sleep: (id, ms) => runner.sleep(`ask:${invocationId}:${id}`, ms),
    };
    const ref = { internalKey, messageId, invocationId };

    const end = async (): Promise<Ending> => {
      const ended = await convex.mutation(api.runQuestions.expire, ref);
      if (!ended) return { state: "unavailable" };
      return ended.answer ? { state: "answered", ...ended.answer } : { state: "expired" };
    };

    const transport: ApprovalTransport = {
      create: async ({ expiresAt }) => {
        await convex.mutation(api.runQuestions.create, {
          ...ref,
          agentTaskId,
          question: clip(question, MAX_QUESTION_LENGTH),
          detail: detail && clip(detail, MAX_QUESTION_DETAIL_LENGTH),
          options,
          allowText,
          ...(envVarName === undefined ? {} : { envVarName }),
          expiresAt,
        });
        return invocationId;
      },
      read: async () => {
        const row = await convex.query(api.runQuestions.get, ref);
        return row && { status: row.status === "answered" ? "approved" : row.status, expiresAt: row.expiresAt };
      },
      // The step below ends it, whatever the wait came to.
      expire: async () => {},
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    };

    // Only the wait. What it decides is not used: on a replay after the run ended
    // the row is gone, and it throws when the answer can't be read.
    let skippedSleeps = 0;
    try {
      const wait = await requestApproval({
        transport,
        runner: scoped,
        invocationId,
        timeoutMs,
        providerId: "",
        projectConnectionId: "",
        toolName: "question",
        displayName: "Question",
        args: {},
      });
      skippedSleeps = wait.skippedSleeps ?? 0;
    } catch (error) {
      console.warn("[wait-for-answer] the wait failed", error);
    }

    // The one record of how it ended, so every replay goes on with the same answer.
    try {
      return { ...(await scoped.run("answer", end)), skippedSleeps };
    } catch (error) {
      console.error("[wait-for-answer] could not read the answer", error);
      return { state: "unavailable", skippedSleeps };
    }
  };
}
