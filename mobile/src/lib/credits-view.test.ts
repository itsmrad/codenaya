import { describe, expect, it } from "vitest";

import type { EntitlementView } from "../../../src/features/billing/entitlement";
import { creditsView } from "./credits-view";

const NOV_15 = Date.UTC(2026, 10, 15, 10);

const summary = (overrides: Partial<EntitlementView> = {}): EntitlementView => ({
  plan: "free",
  paidThroughMs: null,
  platformAllowed: true,
  reason: null,
  billingEnabled: false,
  creditsLeft: 20,
  paidCreditsRemaining: 0,
  freeRemaining: 20,
  debt: 0,
  dayLeft: 60,
  dayResetsAt: Date.UTC(2026, 10, 16),
  monthResetsAt: Date.UTC(2026, 11, 1),
  nextChangeAt: null,
  ...overrides,
});

describe("creditsView", () => {
  it("starts with what can be spent now", () => {
    const view = creditsView(summary({ creditsLeft: 15, freeRemaining: 15, dayLeft: 30 }));
    expect(view.left).toBe("15 credits left");
    expect(view.rows[0]?.label).toBe("This month");
  });

  it("shows the daily limit only when today is the tighter cap", () => {
    const monthTighter = creditsView(summary({ creditsLeft: 15, freeRemaining: 15, dayLeft: 30 }));
    expect(monthTighter.rows.map((row) => row.label)).toEqual(["This month"]);

    const dayTighter = creditsView(summary({ creditsLeft: 10, freeRemaining: 15, dayLeft: 10 }));
    expect(dayTighter.rows.map((row) => row.label)).toEqual(["Today", "This month"]);
    expect(dayTighter.rows[0]?.left).toBe("10 of 60 credits left");
  });

  it("shows paid credits, debt, and a blocked account", () => {
    const paid = creditsView(
      summary({
        plan: "pro",
        creditsLeft: 500,
        freeRemaining: null,
        dayLeft: null,
        paidCreditsRemaining: 500,
        paidThroughMs: Date.UTC(2026, 11, 9),
      }),
    );
    expect(paid.left).toBe("500 credits left");
    expect(paid.rows.some((row) => row.label === "Paid credits" && row.left.startsWith("500"))).toBe(true);
    expect(paid.rows.find((row) => row.label === "Paid credits")?.resets).toMatch(/^Paid through /);

    const owed = creditsView(summary({ creditsLeft: 10, freeRemaining: 20, debt: 10 }));
    expect(owed.rows.some((row) => row.label === "Credits owed")).toBe(true);
    expect(owed.rows.find((row) => row.label === "Credits owed")?.resets).toContain("10 to use now");

    const blocked = creditsView(summary({ platformAllowed: false, creditsLeft: 0, reason: "on_hold" }));
    expect(blocked.blocked).toMatch(/Platform AI is unavailable/);
    expect(blocked.rows).toEqual([]);
  });
});
