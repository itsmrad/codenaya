import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { attachReceipts, bindCustomerRow, ownerDeleted } from "./billing";
import { hasPurchaseGrant } from "./billingCancellation";
import { CHECKOUT_PREPARE_STALE_MS, CUSTOMER_LEASE_STALE_MS } from "./billingCheckout";
import { scheduleCustomer } from "./billingQueue";
import { hasOpenBilling, SUPPORT_CLOSURE } from "./billingRetention";
import { applyPurchaseReversal, queuePaymentRead } from "./billingReversals";
import { appError } from "./errors";

const auditArgs = { operator: v.string(), reason: v.string() };
function audit(action: string, operator: string, reason: string) {
  if (!operator.trim() || operator.length > 64 || operator.includes("@") || !reason.trim() || reason.length > 500) {
    throw appError("INVALID_ARGUMENT", "Provide an operator alias and a review reason");
  }
  return { action, operator, reason, at: Date.now() };
}

/** Dashboard-reviewed recovery only; production calls require explicit approval per run. */
export const resolveUnknownCustomer = internalMutation({
  args: { customerRef: v.id("billingCustomers"), customerId: v.optional(v.string()), ...auditArgs },
  returns: v.null(),
  handler: async (ctx, { customerRef, customerId, operator, reason }) => {
    const resolution = audit("resolveUnknownCustomer", operator, reason);
    const customer = await ctx.db.get("billingCustomers", customerRef);
    if (!customer) throw appError("NOT_FOUND", "Billing customer not found");
    if (customer.creationState !== "unknown") throw appError("INVALID_ARGUMENT", "Customer creation is not unknown");
    if (customerId !== undefined) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(customerId)) throw appError("INVALID_ARGUMENT", "Invalid customer identifier");
      await bindCustomerRow(ctx, { customerRef, customerId });
    } else {
      // Never discard a durable provider identity, including one kept for a held/deleted owner.
      if (customer.customerId !== undefined) throw appError("INVALID_ARGUMENT", "Customer already has a provider identifier");
      await ctx.db.patch("billingCustomers", customerRef, { creationState: "preparing" });
    }
    await ctx.db.patch("billingCustomers", customerRef, {
      creationLeaseId: undefined, creationLeasedAt: undefined,
      resolution: { ...resolution, previousState: customer.creationState },
    });
    console.info("[billingOperator] resolved", { action: resolution.action, customerRef, operator });
    return null;
  },
});

/** Support must verify that the checkout is expired and unpaid before releasing it. */
export const releaseCheckoutLock = internalMutation({
  args: { customerRef: v.id("billingCustomers"), ...auditArgs },
  returns: v.null(),
  handler: async (ctx, { customerRef, operator, reason }) => {
    const resolution = audit("releaseCheckoutLock", operator, reason);
    const customer = await ctx.db.get("billingCustomers", customerRef);
    if (!customer) throw appError("NOT_FOUND", "Billing customer not found");
    const purchase = customer.pendingPurchaseRef && await ctx.db.get("billingPurchases", customer.pendingPurchaseRef);
    if (!purchase || purchase.customerRef !== customerRef || purchase.mode !== customer.mode ||
      purchase.state === "settled" || purchase.state === "processing" || purchase.paymentId !== undefined ||
      (purchase.state === "preparing" && resolution.at - purchase._creationTime < CHECKOUT_PREPARE_STALE_MS)) {
      throw appError("INVALID_ARGUMENT", "Checkout cannot be released");
    }
    // Keep the session id: a late payment must still settle through the normal fenced path.
    await ctx.db.patch("billingPurchases", purchase._id, { state: "terminal", resolution: { ...resolution, previousState: purchase.state } });
    await ctx.db.patch("billingCustomers", customerRef, { pendingPurchaseRef: undefined });
    console.info("[billingOperator] resolved", { action: resolution.action, customerRef, purchaseRef: purchase._id, operator });
    return null;
  },
});

const negative = (type: string) => /^(refund|dispute)\./.test(type);

/** Repairs only quarantined receipts, using our mode-scoped payment binding as authority. */
export const resolveReceipt = internalMutation({
  args: { eventRef: v.id("billingEvents"), action: v.union(v.literal("attach"), v.literal("dismiss")), ...auditArgs },
  returns: v.null(),
  handler: async (ctx, { eventRef, action, operator, reason }) => {
    const resolution = audit(action, operator, reason);
    const row = await ctx.db.get("billingEvents", eventRef);
    if (!row) throw appError("NOT_FOUND", "Receipt not found");
    if (row.state !== "quarantined") throw appError("INVALID_ARGUMENT", "Receipt is not quarantined");
    const purchase = row.paymentId ? await ctx.db.query("billingPurchases")
      .withIndex("by_mode_and_paymentId", q => q.eq("mode", row.mode).eq("paymentId", row.paymentId)).unique() : null;
    const previous = { state: row.state, customerRef: row.customerRef, quarantineReason: row.quarantineReason };
    if (action === "attach") {
      if (!purchase) throw appError("NOT_FOUND", "Payment has no bound purchase");
      const owner = await ctx.db.get("billingCustomers", purchase.customerRef);
      if (!owner || owner.mode !== row.mode) throw appError("CONFLICT", "Payment owner mode differs");
      if (!row.customerRef) {
        await attachReceipts(ctx, owner._id, [row], true);
      } else {
        if (!negative(row.eventType) || row.quarantineReason !== "unsupported" || row.customerRef === owner._id) {
          throw appError("INVALID_ARGUMENT", "Receipt cannot be re-parented");
        }
        const old = await ctx.db.get("billingCustomers", row.customerRef);
        if (!old || old.mode !== row.mode) throw appError("CONFLICT", "Receipt owner mode differs");
        await ctx.db.patch("billingCustomers", old._id, { unresolvedReceipts: old.unresolvedReceipts - 1, inputRevision: old.inputRevision + 1 });
        await ctx.db.patch("billingCustomers", owner._id, { unresolvedReceipts: owner.unresolvedReceipts + 1, inputRevision: owner.inputRevision + 1 });
        await ctx.db.patch("billingEvents", eventRef, { customerRef: owner._id, state: "pending", quarantineReason: undefined, attempts: 0, nextAttemptAt: Date.now() });
        await scheduleCustomer(ctx, old._id);
        await scheduleCustomer(ctx, owner._id);
      }
    } else {
      if (row.customerRef ? negative(row.eventType) : purchase !== null) throw appError("INVALID_ARGUMENT", "Receipt must be reconciled");
      if (row.customerRef) {
        const customer = await ctx.db.get("billingCustomers", row.customerRef);
        if (!customer || customer.mode !== row.mode) throw appError("CONFLICT", "Receipt owner mode differs");
        await ctx.db.patch("billingCustomers", customer._id, { unresolvedReceipts: customer.unresolvedReceipts - 1, inputRevision: customer.inputRevision + 1 });
        await scheduleCustomer(ctx, customer._id);
      }
      await ctx.db.patch("billingEvents", eventRef, { state: "processed" });
    }
    await ctx.db.patch("billingEvents", eventRef, { resolution: { ...resolution, previousState: JSON.stringify(previous) } });
    console.info("[billingOperator] resolved", { action, operator, eventRef });
    return null;
  },
});

export const placeSupportHold = internalMutation({
  args: { customerRef: v.id("billingCustomers"), ...auditArgs },
  returns: v.id("billingAdjustments"),
  handler: async (ctx, { customerRef, operator, reason }) => {
    const placedBy = audit("placeSupportHold", operator, reason);
    const customer = await ctx.db.get("billingCustomers", customerRef);
    if (!customer) throw appError("NOT_FOUND", "Customer not found");
    const ref = await ctx.db.insert("billingAdjustments", {
      customerRef, mode: customer.mode, kind: "support_hold", providerId: "support:" + crypto.randomUUID(),
      paymentId: "", status: "active", countedMinor: 0, holdActive: true, observedAt: placedBy.at,
      placedBy: { ...placedBy, previousState: "absent" },
    });
    await ctx.db.patch("billingCustomers", customerRef, { inputRevision: customer.inputRevision + 1 });
    console.info("[billingOperator] hold placed", { action: placedBy.action, operator, customerRef, adjustmentRef: ref });
    return ref;
  },
});

export const releaseHold = internalMutation({
  args: { adjustmentRef: v.id("billingAdjustments"), ...auditArgs },
  returns: v.null(),
  handler: async (ctx, { adjustmentRef, operator, reason }) => {
    const releasedBy = audit("releaseHold", operator, reason);
    const row = await ctx.db.get("billingAdjustments", adjustmentRef);
    if (!row) throw appError("NOT_FOUND", "Hold not found");
    const customer = await ctx.db.get("billingCustomers", row.customerRef);
    if (!customer || customer.mode !== row.mode) throw appError("CONFLICT", "Hold owner mode differs");
    if (row.kind !== "support_hold" && (row.kind !== "dispute" || !["expired", "other"].includes(row.status))) {
      throw appError("INVALID_ARGUMENT", "Hold needs provider resolution");
    }
    if (!row.holdActive) return null;
    await ctx.db.patch("billingAdjustments", adjustmentRef, {
      holdActive: false, ...(row.kind === "dispute" ? { holdOverrideStatus: row.status } : {}),
      releasedBy: { ...releasedBy, previousState: JSON.stringify({ holdActive: row.holdActive, status: row.status }) },
    });
    await ctx.db.patch("billingCustomers", customer._id, { inputRevision: customer.inputRevision + 1 });
    console.info("[billingOperator] hold released", { action: releasedBy.action, operator, adjustmentRef });
    return null;
  },
});

/** amountMinor is the reviewed cumulative amount for the whole payment, or null for no reversal. */
export const resolveUnreadableReversal = internalMutation({
  args: {
    customerRef: v.id("billingCustomers"), eventRef: v.id("billingEvents"),
    generation: v.number(), inputRevision: v.number(), amountMinor: v.union(v.number(), v.null()), ...auditArgs,
  },
  returns: v.null(),
  handler: async (ctx, { customerRef, eventRef, generation, inputRevision, amountMinor, operator, reason }) => {
    const resolution = audit("resolveUnreadableReversal", operator, reason);
    const customer = await ctx.db.get("billingCustomers", customerRef);
    const row = await ctx.db.get("billingEvents", eventRef);
    if (!customer || !row) throw appError("NOT_FOUND", "Customer or receipt not found");
    if (customer.generation !== generation || customer.inputRevision !== inputRevision) throw appError("CONFLICT", "Customer fence changed");
    if (row.customerRef !== customerRef || row.mode !== customer.mode || !negative(row.eventType) ||
      row.state !== "quarantined" || !["retries_exhausted", "unsupported"].includes(row.quarantineReason ?? "") || !row.paymentId) {
      throw appError("INVALID_ARGUMENT", "Receipt must be an owned dead-lettered reversal");
    }
    const purchase = await ctx.db.query("billingPurchases")
      .withIndex("by_mode_and_paymentId", q => q.eq("mode", customer.mode).eq("paymentId", row.paymentId)).unique();
    if (!purchase || purchase.customerRef !== customerRef) {
      throw appError("INVALID_ARGUMENT", "Payment needs an owned purchase");
    }
    if (!Number.isSafeInteger(purchase.totalMinor) || purchase.totalMinor! <= 0) {
      throw appError("CONFLICT", "Verified gross total unavailable; reconcile the payment before review");
    }
    if (amountMinor !== null && (!Number.isSafeInteger(amountMinor) || amountMinor < 0 || amountMinor > purchase.totalMinor!)) {
      throw appError("INVALID_ARGUMENT", "Amount must be within the payment gross total");
    }
    if (amountMinor !== null) {
      await applyPurchaseReversal(ctx, customer, purchase, amountMinor, purchase.totalMinor!, await ownerDeleted(ctx, customer));
    }
    await ctx.db.patch("billingEvents", eventRef, {
      state: "processed", reviewedReversalMinor: amountMinor,
      resolution: { ...resolution, previousState: JSON.stringify({ state: row.state, customerRef, quarantineReason: row.quarantineReason, reversedMinor: purchase.reversedMinor ?? 0 }) },
    });
    await ctx.db.patch("billingPurchases", purchase._id, { reviewedReversalRef: eventRef });
    await ctx.db.patch("billingCustomers", customerRef, { unresolvedReceipts: customer.unresolvedReceipts - 1, inputRevision: customer.inputRevision + 1 });
    await queuePaymentRead(ctx, customerRef, row.paymentId, resolution.at);
    await scheduleCustomer(ctx, customerRef);
    console.info("[billingOperator] reversal resolved", { action: resolution.action, operator, customerRef, eventRef, purchaseRef: purchase._id });
    return null;
  },
});

/** Rows one closure may review per table; a larger history is refused, never partly checked. */
const MAX_CLOSURE_ROWS = 200;

/**
 * Closes a deletion obligation that automatic recovery handed to support, so retention can purge it later.
 * Bookkeeping only: it grants, refunds, releases and calls nothing, and new evidence still reopens the obligation.
 */
export const closeDeletionSupport = internalMutation({
  args: {
    customerRef: v.id("billingCustomers"), generation: v.number(), inputRevision: v.number(), evidence: v.string(),
    // Must be true exactly when no provider customer is bound: the dashboard showed that none was created.
    noProviderCustomer: v.optional(v.boolean()), ...auditArgs,
  },
  returns: v.null(),
  handler: async (ctx, { customerRef, generation, inputRevision, evidence, noProviderCustomer, operator, reason }) => {
    const resolution = audit(SUPPORT_CLOSURE, operator, reason);
    if (!evidence.trim() || evidence.length > 200 || evidence.includes("@")) throw appError("INVALID_ARGUMENT", "Provide an evidence reference");
    const customer = await ctx.db.get("billingCustomers", customerRef);
    if (!customer) throw appError("NOT_FOUND", "Billing customer not found");
    // A repeated call keeps the first audit.
    if (customer.cancellationLastOutcome === "complete" && customer.resolution?.action === SUPPORT_CLOSURE) return null;
    if (customer.generation !== generation || customer.inputRevision !== inputRevision) throw appError("CONFLICT", "Customer fence changed");
    if (customer.deletedAt === undefined || !customer.cancellationRecoveryRequired || customer.cancellationLastOutcome !== "support") {
      throw appError("INVALID_ARGUMENT", "Customer has no deletion obligation in support");
    }
    if ((noProviderCustomer === true) !== (customer.customerId === undefined)) {
      throw appError("INVALID_ARGUMENT", "Confirm whether a provider customer exists");
    }
    // The checkout route may still report a customer it just created.
    if (customer.creationLeaseId !== undefined && resolution.at - (customer.creationLeasedAt ?? 0) <= CUSTOMER_LEASE_STALE_MS) {
      throw appError("CONFLICT", "Customer creation is still in progress");
    }
    if (await hasOpenBilling(ctx, customer, resolution.at)) throw appError("CONFLICT", "Billing work is still open or unknown");

    const purchases = await ctx.db.query("billingPurchases")
      .withIndex("by_customerRef_and_state", q => q.eq("customerRef", customerRef)).take(MAX_CLOSURE_ROWS + 1);
    const subscriptions = await ctx.db.query("billingSubscriptions")
      .withIndex("by_customerRef_and_status", q => q.eq("customerRef", customerRef)).take(MAX_CLOSURE_ROWS + 1);
    if (purchases.length > MAX_CLOSURE_ROWS || subscriptions.length > MAX_CLOSURE_ROWS) {
      throw appError("LIMIT_EXCEEDED", "Billing history is too large to close");
    }
    // Purchases and subscriptions need a bound customer, so rows without one contradict the operator's finding.
    if (customer.customerId === undefined && purchases.length + subscriptions.length > 0) {
      throw appError("CONFLICT", "Billing records exist without a provider customer");
    }
    // The latest provider read can say active while the local status says ended.
    if (subscriptions.some(row => row.controlRenewable === true)) throw appError("CONFLICT", "A subscription is still active at the provider");
    // `reversedMinor` never decreases, so a reversal that was counted and then undone still looks like returned money.
    for (const [kind, status] of [["refund", "failed"], ["dispute", "won"], ["dispute", "cancelled"]] as const) {
      const undone = await ctx.db.query("billingAdjustments").withIndex("by_customerRef_and_kind_and_status",
        q => q.eq("customerRef", customerRef).eq("kind", kind).eq("status", status)).take(MAX_CLOSURE_ROWS + 1);
      if (undone.length > MAX_CLOSURE_ROWS || undone.some(row => row.countedMinor > 0)) {
        throw appError("CONFLICT", "A counted refund or dispute was later undone");
      }
    }
    for (const purchase of purchases) {
      if (purchase.state === "terminal") continue;
      // Money taken must have been granted or fully returned; a quarantined purchase never grants.
      const returned = (purchase.totalMinor ?? 0) > 0 && (purchase.reversedMinor ?? 0) >= purchase.totalMinor!;
      if (!returned && !(purchase.state === "settled" && await hasPurchaseGrant(ctx, customer, purchase))) {
        throw appError("CONFLICT", "A purchase is neither granted nor fully reversed");
      }
    }
    for (const row of purchases) {
      if (row.cancellationRecoveryRequired) await ctx.db.patch("billingPurchases", row._id, { cancellationRecoveryRequired: false });
    }
    for (const row of subscriptions) {
      if (row.cancellationRecoveryRequired) await ctx.db.patch("billingSubscriptions", row._id, { cancellationRecoveryRequired: false });
    }
    await ctx.db.patch("billingCustomers", customerRef, {
      cancellationRecoveryRequired: false, cancellationLastOutcome: "complete", cancellationNextAttemptAt: undefined,
      cancellationProgress: undefined, cancellationLeaseId: undefined, cancellationLeaseExpiresAt: undefined,
      // The owner stays deleted and held, so "ready" reopens nothing.
      creationState: customer.customerId === undefined ? "preparing" : "ready", creationLeaseId: undefined, creationLeasedAt: undefined,
      resolution: { ...resolution, evidence, previousState: JSON.stringify({
        cancellationLastOutcome: customer.cancellationLastOutcome, cancellationAttempts: customer.cancellationAttempts ?? 0,
        cancellationPhase: customer.cancellationProgress?.phase, cancellationBlocked: customer.cancellationProgress?.blocked,
        creationState: customer.creationState, generation, inputRevision,
      }) },
    });
    console.info("[billingOperator] resolved", { action: resolution.action, customerRef, operator });
    return null;
  },
});
