import type { FunctionReturnType } from "convex/server";

import type { api as generatedApi } from "../../../convex/_generated/api";
import { formatCredits, formatResetTime, PLATFORM_UNAVAILABLE_MESSAGE, usageView } from "./shared";

export type BillingSummary = FunctionReturnType<typeof generatedApi.billingSummary.mine>;

export type CreditsRow = { label: string; left: string; resets?: string };

const creditWord = (n: number) => (n === 1 ? "credit" : "credits");

/**
 * What the web Usage tab shows for `billingSummary.mine`. First line is `left`,
 * what can be spent now. Daily limit only when that is the tighter cap.
 */
export function creditsView(summary: BillingSummary): {
  plan: string;
  left: string;
  blocked?: string;
  rows: CreditsRow[];
} {
  const usage = usageView(summary);
  const left = `${formatCredits(usage.left)} ${creditWord(usage.left)} left`;
  if (usage.blocked) {
    return { plan: `${usage.plan.name} plan`, left, blocked: PLATFORM_UNAVAILABLE_MESSAGE, rows: [] };
  }
  const rows: CreditsRow[] = [];
  if (usage.period === "today" && usage.day) {
    rows.push({
      label: "Today",
      left: `${formatCredits(usage.day.left)} of ${formatCredits(usage.day.total)} credits left`,
      resets: `Resets ${formatResetTime(usage.dayResetsAt)}`,
    });
  }
  if (usage.month) {
    rows.push({
      label: "This month",
      left: `${formatCredits(usage.month.left)} of ${formatCredits(usage.month.total)} credits left`,
      resets: `Resets ${formatResetTime(usage.monthResetsAt)}`,
    });
  }
  if (usage.paid > 0 || !usage.month) {
    rows.push({
      label: "Paid credits",
      left: `${formatCredits(usage.paid)} ${creditWord(usage.paid)}`,
      resets: usage.paidThroughMs === null ? undefined : `Paid through ${formatResetTime(usage.paidThroughMs)}`,
    });
  }
  if (usage.debt > 0) {
    rows.push({
      label: "Credits owed",
      left: `${formatCredits(usage.debt)} ${creditWord(usage.debt)}`,
      resets: `Taken from your credits first, which leaves ${formatCredits(usage.left)} to use now.`,
    });
  }
  return { plan: `${usage.plan.name} plan`, left, rows };
}
