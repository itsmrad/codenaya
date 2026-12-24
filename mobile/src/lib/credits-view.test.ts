import { describe, expect, it } from "vitest";

import { creditsRows, formatResetTime } from "./credits-view";

const OCT_29 = Date.UTC(2026, 9, 29, 12);

describe("creditsRows", () => {
  it("treats a missing account as a full free plan", () => {
    const view = creditsRows(null, OCT_29);
    expect(view.plan).toBe("Free plan");
    expect(view.rows.map((row) => row.label)).toEqual(["Today", "This month"]);
    expect(view.rows[0]?.left).toBe("60 of 60 credits left");
    expect(view.rows[1]?.left).toBe("20 of 20 credits left");
    expect(view.rows[1]?.resets.startsWith("Resets ")).toBe(true);
  });

  it("subtracts what getMine says was used this day and month", () => {
    const view = creditsRows(
      {
        plan: "free",
        periodStartsAt: Date.UTC(2026, 9, 1),
        periodUsed: 5,
        dayStartsAt: Date.UTC(2026, 9, 29),
        dayUsed: 10,
      },
      OCT_29,
    );
    expect(view.rows[0]?.left).toBe("50 of 60 credits left");
    expect(view.rows[1]?.left).toBe("15 of 20 credits left");
  });

  it("shows a paid plan's month with no daily row", () => {
    const view = creditsRows(
      {
        plan: "pro",
        periodStartsAt: Date.UTC(2026, 9, 1),
        periodUsed: 100,
        dayStartsAt: Date.UTC(2026, 9, 29),
        dayUsed: 10,
      },
      OCT_29,
    );
    expect(view.plan).toBe("Pro plan");
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]?.left).toBe("1,900 of 2,000 credits left");
  });
});

describe("formatResetTime", () => {
  it("names the zone, like the web", () => {
    expect(formatResetTime(Date.UTC(2026, 10, 16, 0, 0), "UTC")).toMatch(/Nov 16/);
  });
});
