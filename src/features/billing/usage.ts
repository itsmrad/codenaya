import type { EntitlementView } from "./entitlement";
import { CREDIT_VALUE_USD, PLANS, type Plan } from "./plans";

/** Below this share of the day's or the month's grant, the composer warns (#526). */
export const LOW_CREDITS_SHARE = 0.2;

export interface Allowance {
  left: number;
  total: number;
  /** 0 to 100, for the bar. */
  percentLeft: number;
}

export interface UsageView {
  plan: Plan;
  /** Platform use is off (a hold or deletion), so no balance is shown as spendable. */
  blocked: boolean;
  /** Spendable now, within today's cap and after debt. */
  left: number;
  /** When `left` renews, for the composer's copy; null when paid credits are part of it. */
  period: "today" | "this month" | null;
  /** This month's Free allocation; null in a paid period. */
  month: Allowance | null;
  /** Null when no daily cap applies. */
  day: Allowance | null;
  /** Unspent paid credits, before debt. */
  paid: number;
  debt: number;
  paidThroughMs: number | null;
  monthResetsAt: number;
  dayResetsAt: number;
  isLow: boolean;
}

const allowance = (left: number, total: number): Allowance => ({
  left,
  total,
  percentLeft: total > 0 ? Math.round((left / total) * 100) : 0,
});

/** What the Usage tab and the composer show for the user's entitlement view (`api.billingSummary.mine`). */
export function usageView(view: EntitlementView): UsageView {
  const plan = PLANS[view.plan];
  const blocked = !view.platformAllowed;
  const { creditsLeft: left, debt, paidThroughMs, monthResetsAt, dayResetsAt } = view;
  const month =
    blocked || view.freeRemaining === null ? null : allowance(view.freeRemaining, PLANS.free.monthlyCredits);
  const day =
    blocked || view.dayLeft === null || plan.dailyCreditCap === null ? null : allowance(view.dayLeft, plan.dailyCreditCap);
  const paid = blocked ? 0 : view.paidCreditsRemaining;
  // Everything spendable but for today's cap.
  const balance = month ? Math.max(0, month.left + paid - debt) : left;
  const period = day && day.left <= balance ? "today" : month && paid === 0 ? "this month" : null;
  const isLow =
    balance < plan.monthlyCredits * LOW_CREDITS_SHARE || (day !== null && day.left < day.total * LOW_CREDITS_SHARE);
  return { plan, blocked, left, period, month, day, paid, debt, paidThroughMs, monthResetsAt, dayResetsAt, isLow };
}

/**
 * A reset time in the viewer's time zone, with its name, e.g. "Nov 16, 5:30 AM
 * GMT+5:30": resets happen at UTC midnight, which is rarely local midnight.
 */
export const formatResetTime = (at: number, timeZone?: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).format(at);

/** A billing date in the viewer's time zone, e.g. "Dec 9, 2026". */
export const formatBillingDate = (at: number) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(at);

/** A finished run's cost chip, e.g. "≈ $0.04"; null when it cost no credits. */
export const runCostLabel = (credits: number | null | undefined) =>
  credits ? `≈ $${(credits * CREDIT_VALUE_USD).toFixed(2)}` : null;
