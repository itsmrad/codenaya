import { describe, expect, it } from "vitest";

import { type BotSchedule, nextRunAt, validateSchedule } from "./schedule";

const schedule = (every: BotSchedule["every"], time: string, timeZone = "America/New_York", weekday?: number): BotSchedule =>
  ({ every, time, timeZone, ...(weekday === undefined ? {} : { weekday }) });
/** The next `count` due times after `after`, each asked for from the one before. */
const next = (s: BotSchedule, after: string, count = 1) => {
  const due: string[] = [];
  for (let at = Date.parse(after); due.length < count; due.push(new Date(at).toISOString().slice(0, 16))) at = nextRunAt(s, at);
  return due;
};

describe("nextRunAt", () => {
  it("keeps the local time through both clock changes", () => {
    expect(next(schedule("day", "09:00"), "2026-03-06T15:00Z", 3)).toEqual(["2026-03-07T14:00", "2026-03-08T13:00", "2026-03-09T13:00"]);
    expect(next(schedule("day", "09:00"), "2026-10-30T15:00Z", 3)).toEqual(["2026-10-31T13:00", "2026-11-01T14:00", "2026-11-02T14:00"]);
  });

  it("runs once on the day its local time is skipped, and once on the day it comes twice", () => {
    // 02:30 doesn't exist on March 8: 03:30 EDT. 01:30 comes twice on November 1: the first, in EDT.
    expect(next(schedule("day", "02:30"), "2026-03-07T12:00Z", 2)).toEqual(["2026-03-08T07:30", "2026-03-09T06:30"]);
    expect(next(schedule("day", "01:30"), "2026-10-31T12:00Z", 2)).toEqual(["2026-11-01T05:30", "2026-11-02T06:30"]);
    // Asked between the two: the day's run has been.
    expect(next(schedule("day", "01:30"), "2026-11-01T06:00Z")).toEqual(["2026-11-02T06:30"]);
    // Where the clocks change at midnight, and south of the equator.
    expect(next(schedule("day", "00:00", "Africa/Cairo"), "2026-04-23T12:00Z", 2)).toEqual(["2026-04-23T22:00", "2026-04-24T21:00"]);
    expect(next(schedule("day", "02:30", "Australia/Sydney"), "2026-10-03T00:00Z", 2)).toEqual(["2026-10-03T16:30", "2026-10-04T15:30"]);
  });

  it("goes on every real hour, at its minute in the zone", () => {
    expect(next(schedule("hour", "00:05"), "2026-11-01T04:30Z", 4)).toEqual(["2026-11-01T05:05", "2026-11-01T06:05", "2026-11-01T07:05", "2026-11-01T08:05"]);
    expect(next(schedule("hour", "00:05"), "2026-03-08T05:30Z", 3)).toEqual(["2026-03-08T06:05", "2026-03-08T07:05", "2026-03-08T08:05"]);
    expect(next(schedule("hour", "14:15", "Asia/Kolkata"), "2026-06-01T00:00Z", 2)).toEqual(["2026-06-01T00:45", "2026-06-01T01:45"]);
  });

  it("goes every six hours from its time, at the same local times through a clock change", () => {
    expect(next(schedule("6hours", "09:30"), "2026-06-05T12:00Z", 5)).toEqual([
      "2026-06-05T13:30", "2026-06-05T19:30", "2026-06-06T01:30", "2026-06-06T07:30", "2026-06-06T13:30",
    ]);
    // 02:30 doesn't exist on March 8: 03:30 EDT.
    expect(next(schedule("6hours", "20:30"), "2026-03-08T02:00Z", 3)).toEqual(["2026-03-08T07:30", "2026-03-08T12:30", "2026-03-08T18:30"]);
    // 01:00 comes twice on November 1, and starts once.
    expect(next(schedule("6hours", "01:00"), "2026-11-01T00:30Z", 3)).toEqual(["2026-11-01T05:00", "2026-11-01T12:00", "2026-11-01T18:00"]);
  });

  it("knows the weekday in the owner's zone, not in UTC", () => {
    // Friday 20:00 in New York is Saturday in UTC; the next weekday run is Monday's.
    expect(next(schedule("weekdays", "20:00"), "2026-06-05T12:00Z", 2)).toEqual(["2026-06-06T00:00", "2026-06-09T00:00"]);
    expect(next(schedule("week", "08:00", "Asia/Tokyo", 1), "2026-06-05T00:00Z", 2)).toEqual(["2026-06-07T23:00", "2026-06-14T23:00"]);
  });

  it("is always after the time asked about, even for a due time that is now", () => {
    expect(next(schedule("week", "08:00", "UTC", 1), "2026-06-08T08:00Z")).toEqual(["2026-06-15T08:00"]);
    expect(next(schedule("hour", "00:00", "UTC"), "2026-06-08T08:00Z")).toEqual(["2026-06-08T09:00"]);
    expect(next(schedule("day", "00:00", "UTC"), "2026-12-31T00:00Z")).toEqual(["2027-01-01T00:00"]);
  });
});

describe("validateSchedule", () => {
  it("accepts every kind", () => {
    for (const every of ["hour", "6hours", "day", "weekdays"] as const) expect(validateSchedule(schedule(every, "23:59"))).toBeNull();
    expect(validateSchedule(schedule("week", "00:00", "UTC", 0))).toBeNull();
  });

  it.each([
    schedule("day", "24:00"), schedule("day", "9:00"), schedule("day", "09:60"), schedule("day", ""),
    schedule("day", "09:00", "Mars/One"), schedule("day", "09:00", ""),
    schedule("week", "09:00"), schedule("week", "09:00", "UTC", 7), schedule("week", "09:00", "UTC", 1.5), schedule("day", "09:00", "UTC", 1),
  ])("refuses %o", (bad) => expect(validateSchedule(bad)).toEqual(expect.any(String)));
});
