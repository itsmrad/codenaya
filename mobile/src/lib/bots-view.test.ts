import { describe, expect, it } from "vitest";

import { botLastRunLabel, botScheduleLabel, botStateLabel, showBotsEntry } from "./bots-view";

describe("showBotsEntry", () => {
  it("hides the entry unless bots are on", () => {
    expect(showBotsEntry("on")).toBe(true);
    expect(showBotsEntry("off")).toBe(false);
    expect(showBotsEntry(null)).toBe(false);
    expect(showBotsEntry(undefined)).toBe(false);
  });
});

describe("bot labels", () => {
  it("names state, schedule and last run", () => {
    expect(botStateLabel({ enabled: true })).toBe("On");
    expect(botStateLabel({ enabled: false })).toBe("Off");
    expect(botScheduleLabel({ enabled: true })).toBe("No schedule");
    expect(
      botScheduleLabel({
        enabled: true,
        schedule: { every: "day", time: "09:00", timeZone: "UTC", misses: 0, nextRunAt: 1 },
      }),
    ).toMatch(/^Next start: /);
    expect(
      botScheduleLabel({
        enabled: false,
        schedule: { every: "day", time: "09:00", timeZone: "UTC", misses: 0, nextRunAt: 1 },
      }),
    ).toBe("Scheduled, but the bot is off, so nothing starts.");
    expect(botLastRunLabel({ lastRun: null }, () => "just now")).toBe("Not run yet");
    expect(botLastRunLabel({ lastRun: { runId: "r" as never, status: "failed", at: 1 } }, () => "2 hours ago")).toBe(
      "Failed · 2 hours ago",
    );
  });
});
