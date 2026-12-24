// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { MISSES_TO_STOP_SCHEDULE, SCHEDULE_BATCH_SIZE, SCHEDULE_MAX_LATE_MS } from "../src/features/bots/limits";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A Wednesday. */
const NOON = Date.UTC(2026, 11, 23, 12);
const DAILY = { every: "day" as const, time: "13:00", timeZone: "UTC" };
const DUE = NOON + HOUR;

type Schedule = NonNullable<Doc<"bots">["schedule"]>;
const setup = () => convexTest(schema, modules);
let t: ReturnType<typeof setup>;
let botId: Id<"bots">;

const addBot = (fields: Partial<Doc<"bots">> = {}) => t.run(async (ctx) => {
  const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 });
  return await ctx.db.insert("bots", {
    projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy up", model: { modelId: "auto" }, toolNames: [],
    skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 1_000, enabled: true, consecutiveFailures: 0, updatedAt: 1,
    ...fields,
  });
});
const as = (subject: string) => t.withIdentity({ subject });
const set = (on = true, schedule: FunctionArgs<typeof api.botSchedules.set>["schedule"] = DAILY) =>
  as(ALICE).mutation(api.botSchedules.set, { botId, on, schedule });
const claim = () => t.mutation(api.botSchedules.claimDue, { internalKey: INTERNAL_KEY });
const skip = (switchOff = false, reason = "Busy") =>
  t.mutation(api.botSchedules.recordSkip, { internalKey: INTERNAL_KEY, botId, dueAt: DUE, reason, switchOff });
const bot = () => t.run((ctx) => ctx.db.get("bots", botId)) as Promise<Doc<"bots">>;
const schedule = async () => (await bot()).schedule as Schedule;
const at = (time: number) => vi.setSystemTime(time);

let nextKey = 0;
const admit = (trigger?: "manual" | "schedule") => t.mutation(api.botRuns.admitBotRun, {
  internalKey: INTERNAL_KEY, botId, ownerId: ALICE, dedupeKey: `key-${nextKey++}`, trigger,
});
type End = "completed" | "failed" | "limit" | "owner" | "user_message" | "unstarted";
const work = async (end: End, trigger: "manual" | "schedule" = "schedule") => {
  const run = await admit(trigger);
  if (!run.admitted) throw new Error(run.reason);
  const { runId } = run;
  if (end !== "unstarted") await t.run((ctx) => ctx.db.patch("botRuns", runId, { startedAt: Date.now() }));
  await t.mutation(api.botRuns.endRun, {
    internalKey: INTERNAL_KEY, runId,
    end: end === "completed" ? { status: "completed" }
      : end === "failed" || end === "unstarted" ? { status: "failed", error: "boom" }
        : { status: "stopped", stoppedBy: end },
  });
};

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.stubEnv("BOTS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  at(NOON);
  t = setup();
  botId = await addBot();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("setting a schedule", () => {
  test("the first run is the next due time, and the bot counts as unchanged", async () => {
    at(DUE + 1);
    await set();
    expect(await schedule()).toEqual({ ...DAILY, nextRunAt: DUE + DAY, misses: 0 });
    expect((await bot()).updatedAt).toBe(1);
    expect(await claim()).toEqual([]);
    expect(await as(ALICE).query(api.bots.get, { botId })).toMatchObject({ schedule: DAILY });
  });

  test("switched off it is never due, and keeps its times", async () => {
    await set();
    await set(false);
    expect(await schedule()).toEqual({ ...DAILY, misses: 0 });
    at(DUE);
    expect(await claim()).toEqual([]);
  });

  test("only the owner sets it, with valid values, and the server functions need the internal key", async () => {
    const args = { botId, on: true, schedule: DAILY };
    await expect(as(BOB).mutation(api.botSchedules.set, args)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(t.mutation(api.botSchedules.set, args)).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(set(true, { ...DAILY, timeZone: "Mars/One" })).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect((await bot()).schedule).toBeUndefined();

    await set();
    at(DUE);
    const wrong = { internalKey: "wrong" };
    await expect(t.mutation(api.botSchedules.claimDue, wrong)).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    await expect(t.mutation(api.botSchedules.recordSkip, { ...wrong, botId, dueAt: DUE, reason: "x", switchOff: true }))
      .rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
    expect(await schedule()).toMatchObject({ nextRunAt: DUE });
  });
});

describe("claiming due times", () => {
  test("two ticks at once claim a due time once, and it moves to the next one", async () => {
    await set();
    at(DUE);
    const claims = await Promise.all([claim(), claim()]);
    expect(claims.flat()).toEqual([{ botId, ownerId: ALICE, dueAt: DUE }]);
    expect(await schedule()).toMatchObject({ nextRunAt: DUE + DAY });
    expect((await bot()).updatedAt).toBe(1);
  });

  test("is claimed up to SCHEDULE_MAX_LATE_MS late; later it is skipped with the reason", async () => {
    await set();
    at(DUE + SCHEDULE_MAX_LATE_MS);
    expect(await claim()).toHaveLength(1);
    expect((await schedule()).lastSkip).toBeUndefined();
    at(DUE + DAY + SCHEDULE_MAX_LATE_MS + 1);
    expect(await claim()).toEqual([]);
    expect(await schedule()).toMatchObject({ nextRunAt: DUE + 2 * DAY, lastSkip: { at: DUE + DAY, reason: expect.any(String) } });
  });

  test("after days of downtime there is at most one run, not one per missed time", async () => {
    await set(true, { ...DAILY, every: "hour" });
    at(NOON + 3 * DAY + 5 * MINUTE);
    expect(await claim()).toEqual([]);
    expect(await schedule()).toMatchObject({ nextRunAt: NOON + 3 * DAY + HOUR });
    at(NOON + 3 * DAY + HOUR);
    expect(await claim()).toHaveLength(1);
    expect(await claim()).toEqual([]);
  });

  test("with BOTS_ENABLED off it claims and writes nothing", async () => {
    await set();
    const before = await bot();
    vi.stubEnv("BOTS_ENABLED", "false");
    at(DUE + DAY);
    expect(await claim()).toEqual([]);
    expect(await bot()).toEqual(before);
  });

  test("a bot that is off isn't started, nor when it is switched on again after its time", async () => {
    await set();
    await as(ALICE).mutation(api.bots.update, { botId, enabled: false });
    at(DUE);
    expect(await claim()).toEqual([]);
    expect(await schedule()).toMatchObject({ nextRunAt: DUE + DAY });
    // Switched on between its next time and the tick that would have claimed it.
    at(DUE + DAY + MINUTE);
    await as(ALICE).mutation(api.bots.update, { botId, enabled: true });
    expect(await claim()).toEqual([]);
    expect(await schedule()).toMatchObject({ nextRunAt: DUE + 2 * DAY });
  });

  test("an archived project is not started, the schedule is unchanged by archive, and restore waits for the next future time", async () => {
    await set();
    const projectId = (await bot()).projectId;
    const before = await schedule();
    await as(ALICE).mutation(api.projects.archive, { id: projectId });
    expect(await schedule()).toEqual(before);

    at(DUE);
    expect(await claim()).toEqual([]);
    expect(await schedule()).toMatchObject({ nextRunAt: DUE + DAY });
    expect(await admit("schedule")).toMatchObject({ admitted: false, reason: "project_archived" });
    expect(await admit("manual")).toMatchObject({
      admitted: false,
      reason: "project_archived",
      message: "This project is archived. Restore it to run its bots.",
    });

    await as(ALICE).mutation(api.projects.unarchive, { id: projectId });
    expect(await claim()).toEqual([]);
    at(DUE + DAY);
    expect(await claim()).toEqual([{ botId, ownerId: ALICE, dueAt: DUE + DAY }]);
  });

  test("other edits of the bot leave its schedule alone, also a due time that has come", async () => {
    await set();
    at(DUE);
    await as(ALICE).mutation(api.bots.update, { botId, name: "Sweeper" });
    expect(await claim()).toHaveLength(1);
  });

  test("one tick takes a bounded batch, oldest first", async () => {
    const due = (nextRunAt: number) => ({ schedule: { ...DAILY, misses: 0, nextRunAt } });
    await Promise.all(Array.from({ length: SCHEDULE_BATCH_SIZE }, () => addBot(due(DUE + 1))));
    const oldest = await addBot(due(DUE));
    at(DUE + MINUTE);
    const first = await claim();
    expect(first).toHaveLength(SCHEDULE_BATCH_SIZE);
    expect(first[0].botId).toBe(oldest);
    // The one left over keeps its due time.
    expect(await claim()).toMatchObject([{ dueAt: DUE + 1 }]);
  });

  test("bots that are off or too late don't take the places of those that can start", async () => {
    const due = (nextRunAt: number) => ({ schedule: { ...DAILY, misses: 0, nextRunAt } });
    await Promise.all(Array.from({ length: SCHEDULE_BATCH_SIZE }, (_, i) =>
      addBot(i % 2 ? { ...due(DUE), enabled: false } : due(DUE - DAY))));
    const waiting = await addBot(due(DUE + 1));
    at(DUE + MINUTE);
    expect(await claim()).toEqual([{ botId: waiting, ownerId: ALICE, dueAt: DUE + 1 }]);
  });
});

describe("a schedule that isn't working", () => {
  test.each<End[]>([["failed", "failed", "failed"], ["limit", "limit", "limit"], ["unstarted", "unstarted", "unstarted"], ["failed", "limit", "unstarted"]])(
    "switches itself off after three scheduled runs that didn't complete: %s, %s, %s", async (...ends) => {
      await set();
      for (const end of ends.slice(1)) await work(end);
      expect(await schedule()).toMatchObject({ misses: MISSES_TO_STOP_SCHEDULE - 1, nextRunAt: DUE });
      await work(ends[0]);
      expect(await schedule()).toEqual({ ...DAILY, misses: MISSES_TO_STOP_SCHEDULE, offReason: expect.any(String) });
      at(DUE);
      expect(await claim()).toEqual([]);
    });

  test("the bot still runs by hand after limits switched its schedule off", async () => {
    await set();
    for (let i = 0; i < MISSES_TO_STOP_SCHEDULE; i++) await work("limit");
    expect(await admit("schedule")).toMatchObject({ admitted: false, reason: "schedule_off" });
    expect(await admit("manual")).toMatchObject({ admitted: true });
  });

  test("stops by the owner, runs by hand and skips count neither way; a completed scheduled run starts over", async () => {
    await set();
    await work("limit");
    await work("limit");
    for (const end of ["owner", "user_message"] as const) await work(end);
    for (const end of ["limit", "completed", "failed"] as const) await work(end, "manual");
    await skip();
    expect(await schedule()).toMatchObject({ misses: 2, nextRunAt: DUE });
    await work("completed");
    expect(await schedule()).toMatchObject({ misses: 0 });
  });

  test("a new time keeps the misses; switching it on again starts over and clears the reason", async () => {
    await set();
    await work("limit");
    await work("limit");
    await set(true, { ...DAILY, time: "14:00" });
    expect(await schedule()).toMatchObject({ misses: 2, nextRunAt: DUE + HOUR });
    await work("limit");
    expect(await schedule()).toMatchObject({ offReason: expect.any(String) });
    await set();
    expect(await schedule()).toEqual({ ...DAILY, misses: 0, nextRunAt: DUE });
  });

  test("a skip is kept once, with its reason; one only the owner can fix switches the schedule off", async () => {
    await set();
    await skip();
    await skip(false, "Busy again");
    expect(await schedule()).toMatchObject({ nextRunAt: DUE, lastSkip: { at: DUE, reason: "Busy again" } });
    await skip(true, "The key was deleted");
    expect(await schedule()).toEqual({
      ...DAILY, misses: 0, offReason: "The key was deleted", lastSkip: { at: DUE, reason: "The key was deleted" },
    });
    expect(await bot()).toMatchObject({ enabled: true, updatedAt: 1 });
    // A late skip says nothing about a schedule that is off.
    await skip(false, "Busy");
    expect(await schedule()).toMatchObject({ lastSkip: { reason: "The key was deleted" } });
  });
});

describe("a schedule that asks whether a file changed", () => {
  const refused = { admitted: false, reason: "nothing_changed" };
  const change = async () => {
    vi.setSystemTime(Date.now() + MINUTE);
    const { projectId } = await bot();
    return await t.run((ctx) => ctx.db.insert("files", { projectId, name: `${Date.now()}.md`, type: "file", updatedAt: Date.now() }));
  };
  beforeEach(async () => {
    await change();
    await set(true, { ...DAILY, onlyIfChanged: true });
  });

  test("starts once, then only after a file was added, changed or deleted", async () => {
    await work("completed");
    expect(await admit("schedule")).toMatchObject(refused);
    const id = await change();
    await work("completed");
    expect(await admit("schedule")).toMatchObject(refused);
    await t.run((ctx) => ctx.db.patch("files", id, { updatedAt: Date.now() + 1 }));
    await work("completed");
    await t.run((ctx) => ctx.db.delete("files", id));
    await work("completed");
    expect(await admit("schedule")).toMatchObject(refused);
  });

  test("a change during the run counts for the next one", async () => {
    const run = await admit("schedule");
    if (!run.admitted) throw new Error(run.reason);
    await t.run((ctx) => ctx.db.patch("botRuns", run.runId, { startedAt: Date.now() }));
    await change();
    await t.mutation(api.botRuns.endRun, { internalKey: INTERNAL_KEY, runId: run.runId, end: { status: "completed" } });
    expect(await admit("schedule")).toMatchObject({ admitted: true });
  });

  test("a run that didn't complete, an edit of the bot, a click and a schedule without the question all start it", async () => {
    await work("failed");
    await work("completed");
    vi.setSystemTime(Date.now() + MINUTE);
    await as(ALICE).mutation(api.bots.update, { botId, instructions: "Look at something else" });
    await work("completed");
    await work("completed", "manual");
    expect(await admit("schedule")).toMatchObject(refused);
    await set();
    expect(await admit("schedule")).toMatchObject({ admitted: true });
  });

  test("a look around and a run that does the work each count only for their own kind", async () => {
    await work("completed", "manual");
    expect(await admit("schedule")).toMatchObject(refused);
    await set(true, { ...DAILY, onlyIfChanged: true, suggestOnly: true });
    await work("completed");
    expect(await admit("schedule")).toMatchObject(refused);
  });

  test("a trial doesn't count as a look, nor does how it ends", async () => {
    const run = await t.mutation(api.botRuns.admitBotRun, {
      internalKey: INTERNAL_KEY, botId, ownerId: ALICE, dedupeKey: "trial", trigger: "manual", trial: true,
    });
    if (!run.admitted) throw new Error(run.reason);
    await t.run((ctx) => ctx.db.patch("botRuns", run.runId, { startedAt: Date.now() }));
    await t.run((ctx) => ctx.db.patch("bots", botId, { consecutiveFailures: 1 }));
    await t.mutation(api.botRuns.endRun, { internalKey: INTERNAL_KEY, runId: run.runId, end: { status: "completed" } });
    expect((await bot()).consecutiveFailures).toBe(1);
    expect(await admit("schedule")).toMatchObject({ admitted: true });
  });
});

test("only a scheduled run of a bot set to suggest just looks around", async () => {
  const suggests = async (trigger: "manual" | "schedule") => {
    const run = await admit(trigger);
    if (!run.admitted) throw new Error(run.reason);
    const row = await t.run((ctx) => ctx.db.get("botRuns", run.runId));
    await t.mutation(api.botRuns.endRun, { internalKey: INTERNAL_KEY, runId: run.runId, end: { status: "completed" } });
    return row?.suggests;
  };
  await set();
  expect(await suggests("schedule")).toBeUndefined();
  await set(true, { ...DAILY, suggestOnly: true });
  expect(await suggests("schedule")).toBe(true);
  expect(await suggests("manual")).toBeUndefined();
});

test("a run says what started it; an older app starts by hand", async () => {
  await set();
  await work("completed");
  await work("completed", "manual");
  const old = await admit();
  expect(old).toMatchObject({ admitted: true });
  expect((await t.run((ctx) => ctx.db.query("botRuns").collect())).map(({ trigger }) => trigger)).toEqual(["schedule", "manual", "manual"]);
});
