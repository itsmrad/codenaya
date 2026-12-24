// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { EVENTS_KEPT_PER_BOT, EVENTS_PER_MINUTE, SAME_EVENT_MS } from "../src/features/bots/limits";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { deleteProjectBatch } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const MINUTE = 60_000;
const CHECK = { kind: "bearer" as const, secretHash: "hash-1" };

const setup = () => convexTest(schema, modules);
let t: ReturnType<typeof setup>;
let projectId: Id<"projects">;
let botId: Id<"bots">;

const as = (subject: string) => t.withIdentity({ subject });
const setHook = (secretHash = "hash-1", ownerId = ALICE) =>
  t.mutation(api.botEvents.setHook, { internalKey, ownerId, botId, check: { ...CHECK, secretHash } });
const receive = (hookId: string, more: { key?: string; hasId?: boolean; body?: string; cut?: boolean } = {}) =>
  t.mutation(api.botEvents.receive, { internalKey, hookId, key: "id:1", hasId: true, body: "Build failed", cut: false, ...more });
const received = async (...args: Parameters<typeof receive>) => {
  const result = await receive(...args);
  if (result.state !== "waiting") throw new Error(result.state);
  return result.eventId;
};
const finish = (eventId: Id<"botEvents">, refused?: string) => t.mutation(api.botEvents.finish, { internalKey, eventId, refused });
const view = (subject = ALICE) => as(subject).query(api.botEvents.view, { botId });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("BOTS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 23, 12));
  t = setup();
  await t.run(async (ctx) => {
    projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 });
    botId = await ctx.db.insert("bots", {
      projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy up", model: { modelId: "auto" }, toolNames: [],
      skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 50, enabled: true, consecutiveFailures: 0, updatedAt: 1,
    });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("who may do what", () => {
  test("another user can't see, make or remove a bot's address", async () => {
    await expect(setHook("mine", BOB)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    const hookId = await setHook();
    await expect(view(BOB)).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(as(BOB).mutation(api.botEvents.removeHook, { botId })).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(t.query(api.botEvents.view, { botId })).rejects.toThrow();
    expect(await t.query(api.botEvents.checkOf, { internalKey, hookId })).toEqual(CHECK);
  });

  test("the server's functions need the internal key", async () => {
    const hookId = await setHook();
    const eventId = await received(hookId);
    const wrong = { internalKey: "wrong" };
    await expect(t.mutation(api.botEvents.setHook, { ...wrong, ownerId: ALICE, botId, check: CHECK })).rejects.toThrow();
    await expect(t.query(api.botEvents.checkOf, { ...wrong, hookId })).rejects.toThrow();
    await expect(t.mutation(api.botEvents.receive, { ...wrong, hookId, key: "k", hasId: true, body: "", cut: false })).rejects.toThrow();
    await expect(t.query(api.botEvents.toStart, { ...wrong, eventId })).rejects.toThrow();
    await expect(t.mutation(api.botEvents.finish, { ...wrong, eventId })).rejects.toThrow();
  });
});

describe("the address", () => {
  test("a new secret replaces the old one at the same address, and the owner never gets either back", async () => {
    const hookId = await setHook("hash-1");
    later(MINUTE);
    expect(await setHook("hash-2")).toBe(hookId);
    expect(await t.query(api.botEvents.checkOf, { internalKey, hookId })).toMatchObject({ secretHash: "hash-2" });
    expect((await view()).hook).toEqual({ hookId, kind: "bearer", secretAt: Date.now() });
  });

  test("is unknown when malformed, removed, or while bots are switched off", async () => {
    const hookId = await setHook();
    expect(await t.query(api.botEvents.checkOf, { internalKey, hookId: "nonsense" })).toBeNull();
    vi.stubEnv("BOTS_ENABLED", "");
    expect(await t.query(api.botEvents.checkOf, { internalKey, hookId })).toBeNull();
    vi.stubEnv("BOTS_ENABLED", "true");
    const eventId = await received(hookId);
    await as(ALICE).mutation(api.botEvents.removeHook, { botId });
    expect(await t.query(api.botEvents.checkOf, { internalKey, hookId })).toBeNull();
    expect(await receive(hookId, { key: "id:2" })).toEqual({ state: "gone" });
    // What waited there starts nothing.
    expect(await t.query(api.botEvents.toStart, { internalKey, eventId })).toBeNull();
    expect(await view()).toMatchObject({ hook: null, events: [{ status: "refused", reason: "You removed this bot's web address." }] });
  });

  test("goes with its events when the bot is deleted", async () => {
    const left = () => t.run(async (ctx) =>
      [...await ctx.db.query("botHooks").collect(), ...await ctx.db.query("botEvents").collect()].length);
    await received(await setHook());
    expect(await left()).toBe(2);
    await t.mutation(api.bots.remove, { internalKey, ownerId: ALICE, botId });
    expect(await left()).toBe(0);
  });

  test("goes with a deleted project", async () => {
    await received(await setHook());
    await t.run(async (ctx) => {
      while (!(await deleteProjectBatch(ctx, projectId)));
    });
    expect(await t.run(async (ctx) => [
      ...await ctx.db.query("botHooks").collect(), ...await ctx.db.query("botEvents").collect(), ...await ctx.db.query("bots").collect(),
    ])).toEqual([]);
  });
});

describe("events", () => {
  test("the same event is stored once, also when it comes twice at once", async () => {
    const hookId = await setHook();
    const [a, b] = await Promise.all([received(hookId), received(hookId)]);
    // The second caller hands on the same event: the first may have died before it did.
    expect(b).toBe(a);
    await finish(a);
    expect(await receive(hookId)).toEqual({ state: "known" });
    later(30 * SAME_EVENT_MS);
    expect(await receive(hookId)).toEqual({ state: "known" });
    expect((await view()).events).toHaveLength(1);
  });

  test("without an id the same text is the same event for ten minutes", async () => {
    const hookId = await setHook();
    const plain = { key: "body:1", hasId: false };
    const first = await received(hookId, plain);
    await finish(first);
    later(SAME_EVENT_MS - MINUTE);
    expect(await receive(hookId, plain)).toEqual({ state: "known" });
    later(MINUTE + 10);
    const second = await received(hookId, plain);
    const keys = await Promise.all([first, second].map((id) => t.run(async (ctx) => (await ctx.db.get("botEvents", id))!.status)));
    expect(keys).toEqual(["started", "waiting"]);
    // It may start another run.
    expect((await t.query(api.botEvents.toStart, { internalKey, eventId: second }))!.dedupeKey).toBe(`event:${second}`);
  });

  test("one that started nothing may be sent again after a minute", async () => {
    const hookId = await setHook();
    const first = await received(hookId);
    await finish(first, "Not enough credits.");
    expect(await receive(hookId)).toEqual({ state: "known" });
    later(MINUTE + 10);
    const second = await received(hookId);
    expect(second).not.toBe(first);
    expect((await view()).events).toMatchObject([{ _id: second, status: "waiting" }]);
  });

  test("the first end of an event stands", async () => {
    const eventId = await received(await setHook());
    await finish(eventId);
    await finish(eventId, "Too late.");
    const [event] = (await view()).events;
    expect(event).toMatchObject({ status: "started", body: "Build failed" });
    expect(event.reason).toBeUndefined();
  });

  test("few are taken a minute, and only the newest are kept", async () => {
    const hookId = await setHook();
    for (let index = 0; index < EVENTS_KEPT_PER_BOT + 5; index += 1) {
      if (index > 0 && index % EVENTS_PER_MINUTE === 0) {
        expect(await receive(hookId, { key: "id:over" })).toEqual({ state: "limited" });
        later(MINUTE + 1);
      }
      later(1);
      await received(hookId, { key: `id:${index}`, body: `event ${index}` });
    }
    const { events } = await view();
    expect(events).toHaveLength(EVENTS_KEPT_PER_BOT);
    expect(events[0].body).toBe(`event ${EVENTS_KEPT_PER_BOT + 4}`);
    expect(events.at(-1)!.body).toBe("event 5");
  });

  test("a cut text says so to the bot", async () => {
    const eventId = await received(await setHook(), { cut: true });
    expect(await t.query(api.botEvents.toStart, { internalKey, eventId })).toEqual({
      botId, ownerId: ALICE, dedupeKey: "event:id:1", message: "Build failed\n[The rest was left out.]",
    });
  });
});
