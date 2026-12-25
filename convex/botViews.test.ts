// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { MAX_BOTS_LISTED, RUNS_PAGE_SIZE } from "./botViews";
import schema from "./schema";
import { MAX_BOTS_PER_PROJECT } from "../src/features/bots/limits";

const modules = import.meta.glob("./**/*.ts");
const ALICE = "user_alice";
const BOB = "user_bob";

const setup = () => {
  const t = convexTest(schema, modules);
  return { t, alice: t.withIdentity({ subject: ALICE }), bob: t.withIdentity({ subject: BOB }) };
};
type T = ReturnType<typeof setup>["t"];

const addBot = (t: T, ownerId = ALICE, name = "Tidy") =>
  t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: `${name} app`, ownerId, updatedAt: 1 });
    const botId = await ctx.db.insert("bots", {
      projectId, ownerId, name, mark: "hare", instructions: "Tidy up", model: { modelId: "auto" },
      toolNames: [], skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 100,
      enabled: true, consecutiveFailures: 0, updatedAt: 1,
    });
    return { botId, projectId };
  });

const addRun = (
  t: T,
  { botId, projectId }: { botId: Id<"bots">; projectId: Id<"projects"> },
  run: Partial<Doc<"botRuns">> = {},
) =>
  t.run((ctx) =>
    ctx.db.insert("botRuns", {
      botId, projectId, botName: "Tidy", ownerId: ALICE, dedupeKey: crypto.randomUUID(), depth: 0,
      status: "completed", reservedCredits: 5, ...run,
    }),
  );

beforeEach(() => {
  vi.stubEnv("BOTS_ENABLED", "true");
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 12) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Rows a second apart, so "newest" is not a tie. */
const later = () => vi.advanceTimersByTime(1_000);

describe("ownership", () => {
  test("another user's bots, projects and runs never appear", async () => {
    const { t, alice, bob } = setup();
    const mine = await addBot(t);
    const theirs = await addBot(t, BOB, "Theirs");
    await addRun(t, mine);
    await addRun(t, theirs, { ownerId: BOB, botName: "Theirs", status: "running" });

    const page = await alice.query(api.botViews.list);
    expect(page.bots.map((bot) => bot.name)).toEqual(["Tidy"]);
    expect(page.projects.map((project) => project.name)).toEqual(["Tidy app"]);
    expect((await alice.query(api.botViews.runs, {})).runs.map((run) => run.botName)).toEqual(["Tidy"]);
    expect(await alice.query(api.botViews.runningCount)).toBe(0);
    expect(await bob.query(api.botViews.runningCount)).toBe(1);
  });

  test("a run names its conversation, which only its owner can read", async () => {
    const { t, alice, bob } = setup();
    const bot = await addBot(t);
    const conversationId = await t.run((ctx) =>
      ctx.db.insert("conversations", { projectId: bot.projectId, title: "Tidy", updatedAt: 1, botId: bot.botId }));
    await addRun(t, bot, { conversationId });

    const [run] = (await alice.query(api.botViews.runs, {})).runs;
    expect(run.conversationId).toBe(conversationId);
    expect(await alice.query(api.conversations.getMessages, { conversationId })).toEqual([]);
    expect((await bob.query(api.botViews.runs, {})).runs).toEqual([]);
    await expect(bob.query(api.conversations.getMessages, { conversationId })).rejects.toThrow();
  });

  test("signed out reads nothing", async () => {
    const { t } = setup();
    await expect(t.query(api.botViews.list)).rejects.toThrow();
    await expect(t.query(api.botViews.runs, {})).rejects.toThrow();
    await expect(t.query(api.botViews.runningCount)).rejects.toThrow();
    expect(await t.query(api.botViews.pageState)).toBeNull();
  });

  test("a project that moved to someone else keeps its name to itself", async () => {
    const { t, alice } = setup();
    const bot = await addBot(t);
    await addRun(t, bot);
    await t.run((ctx) => ctx.db.patch("projects", bot.projectId, { ownerId: BOB }));

    expect((await alice.query(api.botViews.runs, {})).runs[0].projectName).toBeNull();
    expect((await alice.query(api.botViews.list)).bots).toEqual([]);
  });
});

test.each(["false", ""])("with BOTS_ENABLED=%j an owner with bots keeps the page and reads only their own", async (value) => {
  const { t, alice, bob } = setup();
  await addRun(t, await addBot(t), { status: "running" });
  await addRun(t, await addBot(t, BOB, "Theirs"), { ownerId: BOB, botName: "Theirs", status: "running" });
  vi.stubEnv("BOTS_ENABLED", value);

  expect(await alice.query(api.botViews.pageState)).toBe("off");
  const page = await alice.query(api.botViews.list);
  expect(page.bots.map((bot) => bot.name)).toEqual(["Tidy"]);
  expect(page.projects.map((project) => project.name)).toEqual(["Tidy app"]);
  expect((await alice.query(api.botViews.runs, {})).runs.map((run) => run.botName)).toEqual(["Tidy"]);
  expect(await alice.query(api.botViews.runningCount)).toBe(1);
  expect((await bob.query(api.botViews.list)).bots.map((bot) => bot.name)).toEqual(["Theirs"]);

  // Other people's bots give nobody else a page.
  expect(await t.withIdentity({ subject: "user_carol" }).query(api.botViews.pageState)).toBeNull();
  expect(await t.query(api.botViews.pageState)).toBeNull();
});

test("with bots on, every signed-in user has the page", async () => {
  expect(await setup().alice.query(api.botViews.pageState)).toBe("on");
});

test("runs page newest first across statuses, with none lost or repeated", async () => {
  const { t, alice } = setup();
  const bot = await addBot(t);
  const statuses = ["completed", "failed", "stopped", "running"] as const;
  const ids: Id<"botRuns">[] = [];
  for (let i = 0; i < RUNS_PAGE_SIZE * 2 + 3; i++) {
    later();
    ids.unshift(await addRun(t, bot, { status: statuses[i % statuses.length] }));
  }

  const seen: Id<"botRuns">[] = [];
  let before: number | undefined;
  for (let pages = 0; pages < 3; pages++) {
    const page = await alice.query(api.botViews.runs, { before });
    seen.push(...page.runs.map((run) => run._id));
    before = page.olderThan ?? undefined;
    expect(page.olderThan === null).toBe(pages === 2);
  }
  expect(seen).toEqual(ids);
});

test("a run carries its project's name and its bot's mark, also after the bot is deleted", async () => {
  const { t, alice } = setup();
  const bot = await addBot(t);
  await addRun(t, bot, { status: "failed", error: "No" });
  expect((await alice.query(api.botViews.runs, {})).runs[0]).toMatchObject({
    projectName: "Tidy app", mark: "hare", error: "No",
  });

  await t.run((ctx) => ctx.db.delete("bots", bot.botId));
  const [run] = (await alice.query(api.botViews.runs, {})).runs;
  expect(run.botName).toBe("Tidy");
  expect(run.mark).toBeUndefined();
});

test("a run says what started it", async () => {
  const { t, alice } = setup();
  const mine = await addBot(t);
  await addRun(t, mine, { trigger: "schedule" });
  expect((await alice.query(api.botViews.runs, {})).runs[0].trigger).toBe("schedule");
});

test("a run carries what it hands on, and a handed-over one the bot that sent it", async () => {
  const { t, alice } = setup();
  const mine = await addBot(t);
  const handoff = { botId: mine.botId, botName: "Review", brief: "Check it", status: "refused" as const, reason: "No" };
  const parentRunId = await addRun(t, mine, { handoff });
  later();
  await addRun(t, mine, { trigger: "handoff", parentRunId, botName: "Review" });

  const [second, first] = (await alice.query(api.botViews.runs, {})).runs;
  expect(second.sentBy).toBe("Tidy");
  expect(first.handoff).toEqual(handoff);
  expect(first.sentBy).toBeUndefined();
});

test("a bot's last run is its newest, started or not", async () => {
  const { t, alice } = setup();
  const bot = await addBot(t);
  const lastRun = async () => (await alice.query(api.botViews.list)).bots[0].lastRun;
  expect(await lastRun()).toBeNull();

  await addRun(t, bot, { startedAt: Date.now() });
  later();
  await addRun(t, bot, { status: "failed" }); // never started
  expect(await lastRun()).toMatchObject({ status: "failed" });

  later();
  const runId = await addRun(t, bot, { status: "running", startedAt: Date.now() });
  expect(await lastRun()).toEqual({ runId, status: "running", at: Date.now() });
});

test("a project being deleted is left out, and its runs lose its name", async () => {
  const { t, alice } = setup();
  const bot = await addBot(t);
  await addRun(t, bot);
  await t.run((ctx) => ctx.db.patch("projects", bot.projectId, { deletingAt: Date.now() }));

  expect(await alice.query(api.botViews.list)).toEqual({ projects: [], bots: [], truncated: false });
  expect((await alice.query(api.botViews.runs, {})).runs[0].projectName).toBeNull();
});

test("a bot saved without a mark keeps the first one on its runs", async () => {
  const { t, alice } = setup();
  const bot = await addBot(t);
  await addRun(t, bot);
  await t.run((ctx) => ctx.db.patch("bots", bot.botId, { mark: undefined }));
  expect((await alice.query(api.botViews.runs, {})).runs[0].mark).toBe("bird");
});

test("bots past the listed limit are left out, and the page is told", async () => {
  const { t, alice } = setup();
  await t.run(async (ctx) => {
    for (let n = 0; n <= MAX_BOTS_LISTED; n += MAX_BOTS_PER_PROJECT) {
      const projectId = await ctx.db.insert("projects", { name: `app ${n}`, ownerId: ALICE, updatedAt: 1 });
      for (let i = 0; i < MAX_BOTS_PER_PROJECT && n + i <= MAX_BOTS_LISTED; i++) {
        await ctx.db.insert("bots", {
          projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy up", model: { modelId: "auto" },
          toolNames: [], skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 100,
          enabled: true, consecutiveFailures: 0, updatedAt: 1,
        });
      }
    }
  });
  const page = await alice.query(api.botViews.list);
  expect(page.bots).toHaveLength(MAX_BOTS_LISTED);
  expect(page.truncated).toBe(true);
});
