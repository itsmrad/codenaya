import type { FunctionReturnType } from "convex/server";

import type { api as generatedApi } from "../../../convex/_generated/api";
import { getProvider } from "./shared";

/** One waiting approval, as `listOwnPendingApprovals` returns it. */
export type WaitingApproval = FunctionReturnType<typeof generatedApi.integrations.listOwnPendingApprovals>[number];

export const providerName = (providerId: string) => getProvider(providerId)?.displayName ?? providerId;

/** Same question line as the web's needs-you card. */
export const needsYouQuestion = (row: Pick<WaitingApproval, "providerId" | "toolName">) =>
  `${providerName(row.providerId)} wants to run ${row.toolName}`;

/** "14:05", in the phone's own time format: when the agent stops waiting. */
export const formatDeadline = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Still waiting: the web withdraws a lapsed one on the client's clock. */
export const waitingNeedsYou = (rows: WaitingApproval[], now: number) =>
  rows.filter((row) => row.expiresAt > now).sort((a, b) => a.expiresAt - b.expiresAt);

/** When to look again: the soonest question that has not lapsed. None left = no timer. */
export function nextNeedsYouLookAt(rows: WaitingApproval[], now: number): number | null {
  const waiting = waitingNeedsYou(rows, now);
  return waiting.length === 0 ? null : waiting[0].expiresAt;
}
