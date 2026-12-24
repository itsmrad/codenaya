import { expect, test } from "vitest";

import { changedFields, changedSchedule, emptyForm, scheduleFormOf, toFields, toSchedule } from "./form";

const blank = emptyForm("bird", { modelId: "auto" });

test("a new bot is given nothing the owner did not tick", () => {
  expect(toFields(blank)).toMatchObject({ toolNames: [], skillKeys: [], connectionIds: [] });
});

test("only what changed is saved, so an old pick can't block a rename", () => {
  const saved = { ...blank, name: "Tidy", skillKeys: ["user:gone"], creditsPerRun: "5", creditsPerDay: "20" };
  expect(changedFields(saved, saved)).toEqual({});
  expect(changedFields(saved, { ...saved, name: " Tidier ", creditsPerDay: "30" })).toEqual({
    name: "Tidier",
    creditsPerDay: 30,
  });
  expect(changedFields(saved, { ...saved, model: { modelId: "other" } })).toEqual({ model: { modelId: "other" } });
});

test.each(["onlyIfChanged", "suggestOnly"] as const)("a schedule's %s is off until the owner switches it on", (name) => {
  const before = scheduleFormOf(undefined);
  expect(before[name]).toBe(false);
  expect(toSchedule(before)).not.toHaveProperty(name);
  expect(changedSchedule({ ...before, on: true }, { ...before, on: true, [name]: true })?.schedule).toMatchObject({ [name]: true });
});

test("a schedule sends a weekday only when weekly, and nothing when it stays as it was", () => {
  const before = scheduleFormOf({ every: "week", time: "07:30", weekday: 0, timeZone: "UTC", misses: 0, nextRunAt: 1 });
  expect(changedSchedule(before, before)).toBeNull();
  expect(changedSchedule(before, { ...before, every: "day" })).toEqual({
    on: true,
    schedule: { every: "day", time: "07:30", timeZone: "UTC" },
  });
  // Switched off, the hidden fields keep what the server has, however they were left.
  expect(changedSchedule(before, { ...before, on: false, time: "" })).toEqual({
    on: false,
    schedule: { every: "week", time: "07:30", weekday: 0, timeZone: "UTC" },
  });
  const never = scheduleFormOf(undefined);
  expect(changedSchedule(never, { ...never, time: "10:00" })).toBeNull();
});
