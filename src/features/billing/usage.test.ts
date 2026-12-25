import { describe, expect, test } from "vitest";

import { accountAvailability, type AvailabilityInput } from "./entitlement";
import type { GrantLot } from "./grants";
import { formatResetTime, runCostLabel, usageView } from "./usage";

const NOV_15 = Date.UTC(2026, 10, 15, 10);
const DAY = 24 * 60 * 60 * 1000;
const account = {
  periodStartsAt: Date.UTC(2026, 10, 1),
  periodUsed: 5,
  dayStartsAt: Date.UTC(2026, 10, 15),
  dayUsed: 30,
};

/** What the page shows at `now`, through the same rule `billingSummary.mine` answers with. */
const viewAt = (input: Partial<AvailabilityInput>, now = NOV_15) =>
  usageView(
    accountAvailability(
      { account: null, enabled: false, periodLots: [], activeLots: [], debt: 0, deleted: false, held: false, ...input },
      now,
    ),
  );

const lot = (kind: GrantLot["kind"], quantity: number, consumed = 0): GrantLot => ({
  _id: kind,
  kind,
  quantity,
  consumed,
  revoked: 0,
  expiresAt: NOV_15 + 10 * DAY,
});
const period = (consumed = 0) => ({ ...lot("current_period", 2_000, consumed), serviceStart: NOV_15 - DAY });

describe("usageView on Free", () => {
  test("no account yet shows the full free grant", () => {
    expect(viewAt({})).toMatchObject({
      plan: { id: "free" },
      blocked: false,
      left: 20,
      month: { left: 20, total: 20, percentLeft: 100 },
      day: { left: 60, total: 60, percentLeft: 100 },
      paid: 0,
      debt: 0,
      monthResetsAt: Date.UTC(2026, 11, 1),
      dayResetsAt: Date.UTC(2026, 10, 16),
      isLow: false,
    });
  });

  test("partial use", () => {
    expect(viewAt({ account })).toMatchObject({
      left: 15,
      period: "this month",
      month: { left: 15, percentLeft: 75 },
      day: { left: 30, percentLeft: 50 },
      isLow: false,
    });
    // 10 of 60 left today is under 20%.
    expect(viewAt({ account: { ...account, dayUsed: 50 } })).toMatchObject({ left: 10, period: "today", isLow: true });
  });

  test("exhausted, even past the grant", () => {
    expect(viewAt({ account: { ...account, periodUsed: 310 } })).toMatchObject({
      left: 0,
      period: "this month",
      month: { left: 0, percentLeft: 0 },
      isLow: true,
    });
  });

  test("a reset that has passed counts as unused", () => {
    const nextDay = Date.UTC(2026, 10, 16, 1);
    expect(viewAt({ account: { ...account, dayUsed: 60 } }, nextDay)).toMatchObject({
      day: { left: 60 },
      month: { left: 15 },
      isLow: false,
    });
    expect(viewAt({ account: { ...account, periodUsed: 300 } }, Date.UTC(2026, 11, 1, 1)).month?.left).toBe(20);
  });

  test("re-derived at the reset time, a fully used day is full again (#552)", () => {
    const usedUp = viewAt({ account: { ...account, dayUsed: 60 } });
    expect(usedUp).toMatchObject({ left: 0, period: "today", day: { left: 0 } });
    expect(viewAt({ account: { ...account, dayUsed: 60 } }, usedUp.dayResetsAt).day).toMatchObject({
      left: 60,
      percentLeft: 100,
    });
  });

  test("debt comes off the Free allocation first", () => {
    expect(viewAt({ enabled: true, debt: 50 })).toMatchObject({ left: 0, month: { left: 0 }, debt: 30, isLow: true });
  });

  test("top-ups left after Pro count next to the allocation, within today's cap", () => {
    const view = viewAt({ enabled: true, activeLots: [lot("top_up", 1_000)] });
    expect(view).toMatchObject({ plan: { id: "free" }, left: 60, period: "today", month: { left: 20 }, paid: 1_000, isLow: false });
  });
});

describe("usageView with paid credits", () => {
  test("a paid period shows its credits, without the Free allocation or a daily cap", () => {
    expect(viewAt({ account, enabled: true, periodLots: [period(500)], activeLots: [period(500)] })).toMatchObject({
      plan: { id: "pro" },
      left: 1_500,
      period: null,
      month: null,
      day: null,
      paid: 1_500,
      paidThroughMs: NOV_15 + 10 * DAY,
      isLow: false,
    });
  });

  test("warns under 20% of Pro's credits, and shows debt that takes from them", () => {
    expect(viewAt({ enabled: true, debt: 100, periodLots: [period(1_600)], activeLots: [period(1_600)] })).toMatchObject({
      left: 300,
      paid: 400,
      debt: 100,
      isLow: true,
    });
  });

  test.each([
    ["Free", {}],
    ["Pro", { enabled: true, periodLots: [period()], activeLots: [period()] }],
  ])("a held %s account shows nothing spendable", (_, input) => {
    expect(viewAt({ ...input, held: true })).toMatchObject({ blocked: true, left: 0, month: null, day: null, paid: 0 });
  });
});

describe("formatResetTime", () => {
  test("shows the time in the viewer's zone, with its name", () => {
    // Some ICU versions put a narrow no-break space before "AM".
    const reset = (timeZone: string) => formatResetTime(Date.UTC(2026, 10, 16), timeZone).replace(/\u202f/g, " ");
    expect(reset("UTC")).toBe("Nov 16, 12:00 AM UTC");
    expect(reset("Asia/Kolkata")).toBe("Nov 16, 5:30 AM GMT+5:30");
  });
});

describe("runCostLabel", () => {
  test("shows credits as dollars, nothing for a free run", () => {
    expect(runCostLabel(4)).toBe("≈ $0.04");
    expect(runCostLabel(0)).toBeNull();
    expect(runCostLabel(null)).toBeNull();
  });
});
