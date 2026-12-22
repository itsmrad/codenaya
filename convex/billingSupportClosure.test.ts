// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { CUSTOMER_LEASE_STALE_MS } from "./billingCheckout";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const mode = "test_mode" as const;
const DELETED = Date.UTC(2025, 7, 31, 12);
const NOW = Date.UTC(2025, 9, 1);
const RETENTION_END = Date.UTC(2027, 1, 28, 12);
const TERMS = { sku: "top_up" as const, catalogVersion: "2026-11-17", productId: "pdt_dummy", quantity: 1, credits: 1000 };
const NOTE = { operator: "support", reason: "Reviewed privately", evidence: "ticket-canary-1" };
type Ref = Id<"billingCustomers">;

const setup = () => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No provider call is allowed"); }));
  vi.spyOn(console, "info").mockImplementation(() => {});
  return convexTest(schema, modules);
};
type T = ReturnType<typeof setup>;
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toMatch(/Reviewed privately|ticket-canary/);
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();
});

const seed = (t: T, patch: Partial<Doc<"billingCustomers">> = {}) => t.run(async ctx => {
  await ctx.db.insert("users", { clerkUserId: "alice", deletedAt: DELETED, updatedAt: DELETED });
  return ctx.db.insert("billingCustomers", {
    mode, userId: "alice", ownerTokenIdentifier: "dummy|alice", customerId: "cus_alice", creationState: "ready",
    deletedAt: DELETED, hold: true, generation: 3, inputRevision: 5, unresolvedReceipts: 0, cancellationRecoveryRequired: true,
    cancellationLastOutcome: "support", cancellationAttempts: 8, cancellationNextAttemptAt: NOW,
    cancellationProgress: { generation: 3, inputRevision: 5, until: 1, phase: "purchases", page: 0, offset: 0, cursor: null, blocked: true },
    ...patch,
  });
});
const read = (t: T, ref: Ref) => t.run(ctx => ctx.db.get("billingCustomers", ref));
const purge = (t: T) => t.mutation(internal.billingRetention.purgeExpiredBillingCustomers, { cursor: null });
const close = (t: T, customerRef: Ref, extra: { generation?: number; inputRevision?: number; noProviderCustomer?: boolean;
  operator?: string; reason?: string; evidence?: string } = {}) =>
  t.mutation(internal.billingOperator.closeDeletionSupport, { customerRef, generation: 3, inputRevision: 5, ...NOTE, ...extra });
const purchase = (ctx: MutationCtx, customerRef: Ref, patch: Partial<Doc<"billingPurchases">> = {}) =>
  ctx.db.insert("billingPurchases", { customerRef, mode, intentId: "intent_1", terms: TERMS, state: "terminal", ...patch });
const subscription = (ctx: MutationCtx, customerRef: Ref, patch: Partial<Doc<"billingSubscriptions">> = {}) =>
  ctx.db.insert("billingSubscriptions", { customerRef, mode, subscriptionId: "sub_1", productId: "pdt_dummy", status: "cancelled", ...patch });
const grant = (ctx: MutationCtx, customerRef: Ref, purchaseRef: Id<"billingPurchases">) => ctx.db.insert("billingGrants", {
  customerRef, purchaseRef, mode, userId: "alice", sourceKey: "top_up:pay_1:0", kind: "top_up", quantity: TERMS.credits, consumed: 0, revoked: 0, expiresAt: 1 });
const receipt = (ctx: MutationCtx, state: Doc<"billingEvents">["state"], owner: Partial<Doc<"billingEvents">>) => ctx.db.insert("billingEvents", {
  mode, webhookId: "evt_1", eventType: "payment.succeeded", paymentId: "pay_1", occurredAt: 1, receivedAt: 1,
  bodyDigest: "a".repeat(64), state, attempts: 0, nextAttemptAt: 1, generation: 0, ...owner });
const adjustment = (ctx: MutationCtx, customerRef: Ref, kind: Doc<"billingAdjustments">["kind"], status: string, holdActive = false, countedMinor = 0) =>
  ctx.db.insert("billingAdjustments", { customerRef, mode, paymentId: "pay_1", kind, providerId: `adj_${kind}_${status}`, status, countedMinor, holdActive, observedAt: 1 });

test("retention purges a support obligation only after the audited closure and the full retention period", async () => {
  const t = setup(), ref = await seed(t);
  const { purchaseRef, subRef, grantRef } = await t.run(async ctx => {
    const purchaseRef = await purchase(ctx, ref, { state: "settled", paymentId: "pay_1", cancellationRecoveryRequired: true });
    return { purchaseRef, grantRef: await grant(ctx, ref, purchaseRef),
      subRef: await subscription(ctx, ref, { cancellationRecoveryRequired: true, paidThrough: 7 }) };
  });
  const lot = await t.run(ctx => ctx.db.get("billingGrants", grantRef));
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).not.toBeNull();

  vi.setSystemTime(NOW);
  await close(t, ref);
  const closed = await read(t, ref);
  expect(closed).toMatchObject({
    cancellationRecoveryRequired: false, cancellationLastOutcome: "complete", hold: true, deletedAt: DELETED, generation: 3, inputRevision: 5,
    resolution: { action: "closeDeletionSupport", ...NOTE, at: NOW, previousState: expect.any(String) },
  });
  expect(JSON.parse(closed!.resolution!.previousState!)).toEqual({ cancellationLastOutcome: "support", cancellationAttempts: 8,
    cancellationPhase: "purchases", cancellationBlocked: true, creationState: "ready", generation: 3, inputRevision: 5 });
  expect(closed?.cancellationProgress).toBeUndefined();
  expect(closed?.cancellationNextAttemptAt).toBeUndefined();
  expect(await t.run(ctx => ctx.db.get("billingPurchases", purchaseRef))).toMatchObject({ state: "settled", cancellationRecoveryRequired: false });
  expect(await t.run(ctx => ctx.db.get("billingSubscriptions", subRef))).toMatchObject({ status: "cancelled", paidThrough: 7, cancellationRecoveryRequired: false });
  // Bookkeeping only: no lot, account or adjustment changes and nothing is scheduled.
  expect(await t.run(ctx => ctx.db.query("billingGrants").take(10))).toEqual([lot]);
  expect(await t.run(ctx => ctx.db.query("creditAccounts").first())).toBeNull();
  expect(await t.run(ctx => ctx.db.query("billingAdjustments").first())).toBeNull();
  expect(await t.run(ctx => ctx.db.system.query("_scheduled_functions").first())).toBeNull();

  vi.setSystemTime(RETENTION_END - 1);
  await purge(t);
  expect(await read(t, ref)).not.toBeNull();
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).toBeNull();
  expect(await t.run(ctx => ctx.db.query("billingPurchases").first())).toBeNull();
});

type Refusal = [string, (ctx: MutationCtx, ref: Ref) => Promise<unknown>];
const refusals: Refusal[] = [
  ...(["preparing", "unknown", "open", "processing", "quarantined"] as const)
    .map(state => [`${state} purchase`, (ctx, ref) => purchase(ctx, ref, { state })] as Refusal),
  ["settled purchase without its grant", (ctx, ref) => purchase(ctx, ref, { state: "settled", paymentId: "pay_1", totalMinor: 2000 })],
  ["partly reversed purchase without its grant", (ctx, ref) => purchase(ctx, ref, { state: "settled", paymentId: "pay_1", totalMinor: 2000, reversedMinor: 1999 })],
  ["reversed purchase with an unknown total", (ctx, ref) => purchase(ctx, ref, { state: "settled", paymentId: "pay_1", reversedMinor: 2000 })],
  ...(["pending", "active", "quarantined"] as const)
    .map(status => [`${status} subscription`, (ctx, ref) => subscription(ctx, ref, { status })] as Refusal),
  ["ended subscription that the provider last reported active", (ctx, ref) => subscription(ctx, ref, { controlRenewable: true })],
  ["pending control", (ctx, ref) => subscription(ctx, ref, { controlPendingAt: 1, controlOperation: "cancel" })],
  ...(["pending", "processing", "quarantined"] as const)
    .map(state => [`${state} receipt`, (ctx, ref) => receipt(ctx, state, { customerRef: ref })] as Refusal),
  ["unmapped quarantined receipt", ctx => receipt(ctx, "quarantined", { providerCustomerId: "cus_alice", quarantineReason: "unmapped" })],
  ...["pending", "review", "other"]
    .map(status => [`${status} refund`, (ctx, ref) => adjustment(ctx, ref, "refund", status)] as Refusal),
  ...["opened", "challenged", "expired", "other"]
    .map(status => [`${status} dispute with a released hold`, (ctx, ref) => adjustment(ctx, ref, "dispute", status)] as Refusal),
  ...([["refund", "failed"], ["dispute", "won"], ["dispute", "cancelled"]] as const)
    .map(([kind, status]) => [`counted ${kind} later ${status}`, (ctx, ref) => adjustment(ctx, ref, kind, status, false, 2000)] as Refusal),
  ["active support hold", (ctx, ref) => adjustment(ctx, ref, "support_hold", "active", true)],
  ["unresolved receipt counter", (ctx, ref) => ctx.db.patch("billingCustomers", ref, { unresolvedReceipts: 1 })],
  ["live receipt lease", (ctx, ref) => ctx.db.patch("billingCustomers", ref, { leaseExpiresAt: NOW + 1 })],
  ["live cancellation lease", (ctx, ref) => ctx.db.patch("billingCustomers", ref, { cancellationLeaseId: "lease", cancellationLeaseExpiresAt: NOW + 1 })],
  ["checkout lock", async (ctx, ref) => ctx.db.patch("billingCustomers", ref, { pendingPurchaseRef: await purchase(ctx, ref) })],
  ["owner that is not deleted", (ctx, ref) => ctx.db.patch("billingCustomers", ref, { deletedAt: undefined })],
  ["pending obligation", (ctx, ref) => ctx.db.patch("billingCustomers", ref, { cancellationLastOutcome: "pending" })],
  ["retrying obligation", (ctx, ref) => ctx.db.patch("billingCustomers", ref, { cancellationLastOutcome: "retry" })],
  ["automatically completed obligation", (ctx, ref) => ctx.db.patch("billingCustomers", ref, { cancellationLastOutcome: "complete", cancellationRecoveryRequired: false })],
];
test.each(refusals)("refuses and changes nothing: %s", async (_name, block) => {
  const t = setup(), ref = await seed(t);
  const marked = await t.run(async ctx => {
    await block(ctx, ref);
    return subscription(ctx, ref, { subscriptionId: "sub_marked", cancellationRecoveryRequired: true });
  });
  const before = await read(t, ref);
  await expect(close(t, ref)).rejects.toThrow();
  expect(await read(t, ref)).toEqual(before);
  expect(await t.run(ctx => ctx.db.get("billingSubscriptions", marked))).toMatchObject({ cancellationRecoveryRequired: true });
});

test.each(["settled", "quarantined"] as const)("a fully returned %s charge can close without changing its state", async state => {
  const t = setup(), ref = await seed(t);
  const purchaseRef = await t.run(async ctx => {
    await adjustment(ctx, ref, "refund", "succeeded", false, 2000);
    await adjustment(ctx, ref, "refund", "failed"); // Never counted, so it doesn't block.
    await subscription(ctx, ref, { controlRenewable: false });
    return purchase(ctx, ref, { state, paymentId: "pay_1", totalMinor: 2000, reversedMinor: 2000, cancellationRecoveryRequired: true });
  });
  await close(t, ref);
  expect(await t.run(ctx => ctx.db.get("billingPurchases", purchaseRef))).toMatchObject({ state, reversedMinor: 2000, cancellationRecoveryRequired: false });
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).toBeNull();
});

test.each([
  { generation: 2 }, { inputRevision: 4 }, { operator: "" }, { operator: "a@b" }, { reason: " " },
  { evidence: " " }, { evidence: "a@b" }, { evidence: "a".repeat(201) }, { noProviderCustomer: true },
])("refuses a stale fence, bad audit fields or a contradictory customer claim: %j", async extra => {
  const t = setup(), ref = await seed(t);
  await expect(close(t, ref, extra)).rejects.toThrow();
  expect(await read(t, ref)).toMatchObject({ cancellationLastOutcome: "support", cancellationRecoveryRequired: true });
});

test("a repeated closure keeps the first audit; new evidence reopens the obligation and blocks retention", async () => {
  const t = setup(), ref = await seed(t);
  await close(t, ref);
  const closed = await read(t, ref);
  vi.setSystemTime(NOW + 1000);
  await close(t, ref, { operator: "other", reason: "Again", evidence: "ticket-2" });
  expect(await read(t, ref)).toEqual(closed);
  await t.mutation(internal.billing.bindSubscription, { customerRef: ref, mode, subscriptionId: "sub_late", productId: "pdt_dummy" });
  expect(await read(t, ref)).toMatchObject({ cancellationRecoveryRequired: true, cancellationLastOutcome: "pending" });
  await expect(close(t, ref)).rejects.toThrow();
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).not.toBeNull();
});

test("a late-bound provider customer left in unknown creation can close and expire", async () => {
  const t = setup(), ref = await seed(t, { creationState: "unknown", creationLeaseId: "lease", creationLeasedAt: 1 });
  await close(t, ref);
  expect(await read(t, ref)).toMatchObject({ creationState: "ready", customerId: "cus_alice", hold: true });
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).toBeNull();
});

const unbound = { customerId: undefined, cancellationProgress: undefined };
test.each([
  ["never created", { creationState: "preparing" as const }],
  ["crashed create", { creationState: "preparing" as const, creationLeaseId: "lease", creationLeasedAt: NOW - CUSTOMER_LEASE_STALE_MS - 1 }],
  ["unknown create", { creationState: "unknown" as const, creationLeaseId: "lease", creationLeasedAt: 1 }],
])("no provider customer (%s): recovery hands to support, and only an explicit finding closes it", async (_name, state) => {
  const t = setup();
  for (const [key, value] of Object.entries({ CODENAYA_DEPLOYMENT: "development", DODO_PAYMENTS_ENVIRONMENT: mode,
    DODO_PAYMENTS_BUSINESS_ID: "bus_dummy", DODO_PAYMENTS_API_KEY: "sk_dummy", DODO_PAYMENTS_PRO_PRODUCT_ID: "pdt_pro",
    DODO_PAYMENTS_TOP_UP_PRODUCT_ID: "pdt_top", CODENAYA_BILLING_ENABLED: "false" })) vi.stubEnv(key, value);
  const ref = await seed(t, { ...unbound, ...state, cancellationLastOutcome: "pending", cancellationAttempts: 0 });
  await t.action(internal.billingCancellation.recoverCustomer, { customerRef: ref });
  expect(await read(t, ref)).toMatchObject({ cancellationLastOutcome: "support", cancellationRecoveryRequired: true });

  await expect(close(t, ref)).rejects.toThrow();
  await close(t, ref, { noProviderCustomer: true });
  const closed = await read(t, ref);
  expect(closed).toMatchObject({ cancellationLastOutcome: "complete", cancellationRecoveryRequired: false, creationState: "preparing" });
  expect(closed?.customerId).toBeUndefined();
  expect(closed?.creationLeaseId).toBeUndefined();
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).toBeNull();
});

test("no provider customer: a fresh create or any billing row refuses, and a late customer reopens", async () => {
  const t = setup(), ref = await seed(t, { ...unbound, creationState: "preparing", creationLeaseId: "lease", creationLeasedAt: NOW - CUSTOMER_LEASE_STALE_MS });
  await expect(close(t, ref, { noProviderCustomer: true })).rejects.toThrow();
  vi.setSystemTime(NOW + 1);
  const stray = await t.run(ctx => purchase(ctx, ref));
  await expect(close(t, ref, { noProviderCustomer: true })).rejects.toThrow();
  await t.run(ctx => ctx.db.delete("billingPurchases", stray));
  await close(t, ref, { noProviderCustomer: true });
  await t.mutation(internal.billing.bindCustomer, { customerRef: ref, customerId: "cus_late" });
  expect(await read(t, ref)).toMatchObject({ customerId: "cus_late", cancellationRecoveryRequired: true, cancellationLastOutcome: "pending" });
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).not.toBeNull();
});

test("retention does not infer a missing provider customer without the operator's closure", async () => {
  const t = setup(), ref = await seed(t, { ...unbound, creationState: "preparing", cancellationRecoveryRequired: false, cancellationLastOutcome: "complete" });
  vi.setSystemTime(RETENTION_END);
  await purge(t);
  expect(await read(t, ref)).not.toBeNull();
});
