import { useMutation, useQueries } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import type { WaitingQuestion } from "../needs-you";

// One object for good: a new one each render makes `useQueries` loop.
const QUERIES = { waiting: { query: api.runQuestions.listOwnPending, args: {} } };
const NONE: WaitingQuestion[] = [];

/**
 * What the agent asks the user in all their projects, the first to lapse first.
 * None while loading and when the query fails, as it does while the web app is
 * deployed ahead of Convex: `useQueries` returns a failure instead of throwing it.
 */
export const useWaitingQuestions = () => {
  const result = useQueries(QUERIES).waiting;
  return Array.isArray(result) ? (result as WaitingQuestion[]) : NONE;
};

export const useAnswerQuestion = () => useMutation(api.runQuestions.answer);
