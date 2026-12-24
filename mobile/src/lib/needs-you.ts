import type { FunctionReturnType } from "convex/server";

import type { api as generatedApi } from "../../../convex/_generated/api";
import { getProvider } from "./shared";

/** One waiting approval, as `listOwnPendingApprovals` returns it. */
export type WaitingApproval = FunctionReturnType<typeof generatedApi.integrations.listOwnPendingApprovals>[number];

export const providerName = (providerId: string) => getProvider(providerId)?.displayName ?? providerId;

/** Same question line as the web's needs-you card. */
export const needsYouQuestion = (row: Pick<WaitingApproval, "providerId" | "toolName">) =>
  `${providerName(row.providerId)} wants to run ${row.toolName}`;

/** Still waiting: the web withdraws a lapsed one on the client's clock. */
export const waitingNeedsYou = (rows: WaitingApproval[], now: number) =>
  rows.filter((row) => row.expiresAt > now).sort((a, b) => a.expiresAt - b.expiresAt);
