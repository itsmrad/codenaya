import type { FunctionReturnType } from "convex/server";

import type { api as generatedApi } from "../../../convex/_generated/api";

/** One waiting approval, as `listOwnPendingApprovals` returns it. */
export type WaitingApproval = FunctionReturnType<typeof generatedApi.integrations.listOwnPendingApprovals>[number];

/** A question of the agent's own, as `runQuestions.listOwnPending` returns it. */
export type WaitingQuestion = FunctionReturnType<typeof generatedApi.runQuestions.listOwnPending>[number];
export type WaitingRow = WaitingApproval | WaitingQuestion;

export const isQuestion = (row: WaitingRow): row is WaitingQuestion => "question" in row;

/** The service, with the account's label when it has its own. */
export const providerName = (row: WaitingApproval) => row.providerName ?? row.providerId;

/** Same question line as the web's needs-you card. */
export const needsYouQuestion = (row: WaitingRow) =>
  isQuestion(row) ? row.question : `${providerName(row)} wants to run ${row.toolName}`;

/** "14:05", in the phone's own time format: when the agent stops waiting. */
export const formatDeadline = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Still waiting: the web withdraws a lapsed one on the client's clock. */
export const waitingNeedsYou = (rows: WaitingRow[], now: number) =>
  rows.filter((row) => row.expiresAt > now).sort((a, b) => a.expiresAt - b.expiresAt);

/** When to look again: the soonest question that has not lapsed. None left = no timer. */
export function nextNeedsYouLookAt(rows: WaitingRow[], now: number): number | null {
  const waiting = waitingNeedsYou(rows, now);
  return waiting.length === 0 ? null : waiting[0].expiresAt;
}
