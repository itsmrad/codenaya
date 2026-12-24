import type { FunctionReturnType } from "convex/server";

import type { api as generatedApi } from "../../../convex/_generated/api";
import { creditStanding, formatCredits, PLANS } from "./shared";

export type CreditAccount = FunctionReturnType<typeof generatedApi.credits.getMine>;

/** Same reset wording as the web's Usage tab. */
export const formatResetTime = (at: number, timeZone?: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).format(at);

export type CreditsRow = { label: string; left: string; resets: string };

/**
 * Balance and renewal from `credits.getMine`, in the web's words. A missing
 * account is the free plan before the first metered run.
 */
export function creditsRows(account: CreditAccount, now: number): { plan: string; rows: CreditsRow[] } {
  const plan = PLANS[account?.plan ?? "free"];
  const standing = creditStanding(plan, account, now);
  const rows: CreditsRow[] = [];
  if (standing.dayLeft !== null && plan.dailyCreditCap !== null) {
    rows.push({
      label: "Today",
      left: `${formatCredits(standing.dayLeft)} of ${formatCredits(plan.dailyCreditCap)} credits left`,
      resets: `Resets ${formatResetTime(standing.dayResetsAt)}`,
    });
  }
  rows.push({
    label: "This month",
    left: `${formatCredits(standing.monthLeft)} of ${formatCredits(plan.monthlyCredits)} credits left`,
    resets: `Resets ${formatResetTime(standing.monthResetsAt)}`,
  });
  return { plan: `${plan.name} plan`, rows };
}
