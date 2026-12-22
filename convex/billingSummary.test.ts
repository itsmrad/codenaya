// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const ALICE = "user_alice";
const BOB = "user_bob";
const NOV = Date.UTC(2026, 10, 1);
const NOW = Date.UTC(2026, 10, 19, 10);
const DAY = 24 * 60 * 60 * 1000;

const setup = () => convexTest(schema, modules);
type TestConvex = ReturnType<typeof setup>;
type Mode = "test_mode" | "live_mode";

/** A users row, billing customer and billing-enabled credit account for `userId`. */
const seed = (t: TestConvex, userId = ALICE, fields: { freeUsed?: number; creditDebt?: number; mode?: Mode } = {}) =>
  t.run(async (ctx) => {
    const { freeUsed = 0, creditDebt, mode = "test_mode" } = fields;
    await ctx.db.insert("users", { clerkUserId: userId, updatedAt: 1 });
    await ctx.db.insert("creditAccounts", {
      userId, plan: "free", periodStartsAt: NOV, periodUsed: freeUsed, dayStartsAt: Date.UTC(2026, 10, 19), dayUsed: 0,
      paidCreditsVersion: 1, paidCreditsMode: mode, freeMonthStartsAt: NOV, freeUsed, freeDebtOffset: 0, creditDebt,
    });
    return await ctx.db.insert("billingCustomers", {
      mode, ownerTokenIdentifier: `https://clerk.synthetic|${userId}`, userId,
      creationState: "ready", generation: 0, inputRevision: 0, unresolvedReceipts: 0,
    });
  });

type Lot = { quantity: number; consumed?: number; revoked?: number; fullyReversed?: true };

const insertLot = (t: TestConvex, customerRef: Id<"billingCustomers">, lot: Lot, terms:
  { kind: "top_up"; expiresAt: number } | { kind: "current_period"; expiresAt: number; serviceStart: number; serviceEnd: number }) =>
  t.run(async (ctx) => {
    const { mode, userId } = (await ctx.db.get("billingCustomers", customerRef))!;
    const { consumed = 0, revoked = 0 } = lot;
    await ctx.db.insert("billingGrants", {
      mode, userId, customerRef, sourceKey: `${userId}:${terms.kind}:${terms.expiresAt}`, ...lot, ...terms, consumed, revoked,
      ...(consumed + revoked >= lot.quantity ? { exhausted: true as const } : {}),
    });
  });

/** A period lot running from day `start` to day `end`, counted from NOW. */
const period = (t: TestConvex, customerRef: Id<"billingCustomers">, start: number, end: number, lot: Partial<Lot> = {}) =>
  insertLot(t, customerRef, { quantity: 2000, ...lot },
    { kind: "current_period", expiresAt: NOW + end * DAY, serviceStart: NOW + start * DAY, serviceEnd: NOW + end * DAY });

const topUp = (t: TestConvex, customerRef: Id<"billingCustomers">, end: number, lot: Partial<Lot> = {}) =>
  insertLot(t, customerRef, { quantity: 1000, ...lot }, { kind: "top_up", expiresAt: NOW + end * DAY });

const summary = (t: TestConvex, subject = ALICE) => t.withIdentity({ subject }).query(api.billingSummary.mine, { now: NOW });

beforeEach(() => {
  vi.stubEnv("CODENAYA_DEPLOYMENT", "development");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("billingSummary.mine", () => {
  test("refuses a signed-out caller", async () => {
    const t = setup();
    await seed(t);
    await expect(t.query(api.billingSummary.mine, { now: NOW })).rejects.toThrow("Unauthorized");
  });

  test("Free has 20 credits a month, before and after billing is enabled", async () => {
    const t = setup();
    const free = { plan: "free", paidThroughMs: null, platformAllowed: true, creditsLeft: 20, paidCreditsRemaining: 0, freeRemaining: 20, debt: 0 };
    expect(await summary(t)).toMatchObject({ ...free, billingEnabled: false });
    await seed(t);
    expect(await summary(t)).toMatchObject({ ...free, billingEnabled: true });
  });

  test("an exhausted Free month has nothing left", async () => {
    const t = setup();
    await seed(t, ALICE, { freeUsed: 20 });
    expect(await summary(t)).toMatchObject({ plan: "free", creditsLeft: 0, freeRemaining: 0 });
  });

  test("debt comes off what can be spent, on Free and in a paid period", async () => {
    const t = setup();
    await seed(t, ALICE, { creditDebt: 30 });
    expect(await summary(t)).toMatchObject({ plan: "free", creditsLeft: 0, debt: 30 });
    await period(t, await seed(t, BOB, { creditDebt: 40 }), -10, 20);
    expect(await summary(t, BOB)).toMatchObject({ plan: "pro", creditsLeft: 1960, paidCreditsRemaining: 2000, debt: 40 });
  });

  test("a paid period is Pro and counts only the caller's unspent, unexpired lots", async () => {
    const t = setup();
    const alice = await seed(t);
    await period(t, alice, -10, 20, { consumed: 500 });
    await topUp(t, alice, 100, { revoked: 200 });
    await topUp(t, alice, -1);
    await topUp(t, await seed(t, BOB), 100);

    expect(await summary(t)).toMatchObject({
      plan: "pro", paidThroughMs: NOW + 20 * DAY, creditsLeft: 2300, paidCreditsRemaining: 2300, freeRemaining: null, dayLeft: null,
    });
    // Bob keeps his own top-up, within Free's daily cap, and sees nothing of Alice's.
    expect(await summary(t, BOB)).toMatchObject({
      plan: "free", paidThroughMs: null, creditsLeft: 60, paidCreditsRemaining: 1000, freeRemaining: 20,
    });
  });

  test("a caller can't ask for another user's summary", async () => {
    const t = setup();
    await period(t, await seed(t), -10, 20);
    await expect(
      t.withIdentity({ subject: BOB }).query(api.billingSummary.mine, { now: NOW, userId: ALICE } as never),
    ).rejects.toThrow();
  });

  test("an adjacent renewal extends the paid-through date; a refunded one doesn't", async () => {
    const t = setup();
    const alice = await seed(t);
    await period(t, alice, -10, 20);
    await period(t, alice, 20, 50);
    expect(await summary(t)).toMatchObject({ paidThroughMs: NOW + 50 * DAY, creditsLeft: 2000 });

    const bob = await seed(t, BOB);
    await period(t, bob, -10, 20);
    await period(t, bob, 20, 50, { revoked: 2000, fullyReversed: true });
    expect(await summary(t, BOB)).toMatchObject({ plan: "pro", paidThroughMs: NOW + 20 * DAY });
  });

  test("a period after a gap doesn't extend the paid-through date", async () => {
    const t = setup();
    const alice = await seed(t);
    await period(t, alice, -10, 20);
    await period(t, alice, 25, 55);
    expect(await summary(t)).toMatchObject({ plan: "pro", paidThroughMs: NOW + 20 * DAY });
  });

  test("a hold leaves nothing to spend", async () => {
    const t = setup();
    const alice = await seed(t);
    await period(t, alice, -10, 20);
    await t.run((ctx) => ctx.db.patch("billingCustomers", alice, { hold: true }));
    expect(await summary(t)).toMatchObject({ plan: "pro", platformAllowed: false, reason: "on_hold", creditsLeft: 0 });
  });

  test("a deleted user has no plan and nothing to spend", async () => {
    const t = setup();
    await period(t, await seed(t), -10, 20);
    await t.run(async (ctx) => {
      const user = await ctx.db.query("users").first();
      await ctx.db.patch("users", user!._id, { deletedAt: NOW });
    });
    expect(await summary(t)).toMatchObject({ plan: "free", platformAllowed: false, reason: "deleted", creditsLeft: 0 });
  });

  test("an account in another deployment's billing mode gets no paid benefits and nothing to spend", async () => {
    const t = setup();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await period(t, await seed(t, ALICE, { mode: "live_mode" }), -10, 20);
    expect(await summary(t)).toMatchObject({
      plan: "free", billingEnabled: false, platformAllowed: false, creditsLeft: 0, paidCreditsRemaining: 0,
    });
  });
});
