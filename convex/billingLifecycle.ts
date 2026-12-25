import type { UserIdentity } from "convex/server";
import { v } from "convex/values";
import { canUncancel, CONTROL_WRITE_WINDOW_MS } from "../src/features/billing/subscription-controls";
import type { Doc } from "./_generated/dataModel";
import { mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { ownerDeleted } from "./billing";
import { deploymentBillingMode } from "./billingEnv";
import { markPollDue, schedulePollAfterControl } from "./billingPoll";
import { hasActiveHold } from "./billingReversals";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { billingModeValidator } from "./schema";

async function authorize(ctx: MutationCtx, internalKey: string) {
  validateInternalKey(internalKey);
  return await verifyAuth(ctx);
}

type Customer = Doc<"billingCustomers">;

/** The caller's live customer in `mode`; null when it is missing, foreign or deleted. */
async function ownedCustomer(ctx: QueryCtx, identity: UserIdentity, mode: Customer["mode"]) {
  const customer = await ctx.db.query("billingCustomers").withIndex("by_mode_and_userId", q =>
    q.eq("mode", mode).eq("userId", identity.subject)).unique();
  return !customer || customer.ownerTokenIdentifier !== identity.tokenIdentifier || customer.userId !== identity.subject ||
    await ownerDeleted(ctx, customer) ? null : customer;
}

async function currentSubscription(ctx: QueryCtx, customer: Customer) {
  const sub = customer.activeSubscriptionRef && await ctx.db.get("billingSubscriptions", customer.activeSubscriptionRef);
  return !sub || sub.customerRef !== customer._id || sub.mode !== customer.mode ? null : sub;
}

const isHeld = async (ctx: QueryCtx, customer: Customer) => customer.hold === true || await hasActiveHold(ctx, customer._id);

const resumable = (sub: Doc<"billingSubscriptions">, held: boolean, now: number) => canUncancel({
  deleted: false, held, renewable: sub.controlRenewable === true, cancelAt: sub.cancelAt, paidThrough: sub.paidThrough,
}, now);

/**
 * What the Billing tab shows and offers for the caller's subscription. Display
 * state only, never provider ids or lease data. `now` is the client's clock:
 * `prepareControl` decides again on the server's.
 */
export const mine = query({
  args: { now: v.number() },
  returns: v.object({
    hasBillingAccount: v.boolean(),
    renewal: v.union(v.literal("none"), v.literal("renews"), v.literal("ends")),
    /** When it renews or ends; null when `renewal` is "none". */
    dateMs: v.union(v.number(), v.null()),
    pending: v.boolean(),
    canCancel: v.boolean(),
    canResume: v.boolean(),
    /** Over at the provider, which can't restore it; paid time may remain. */
    ended: v.boolean(),
  }),
  handler: async (ctx, { now }) => {
    const identity = await verifyAuth(ctx);
    const mode = deploymentBillingMode();
    const customer = mode && await ownedCustomer(ctx, identity, mode);
    const none = { hasBillingAccount: false, renewal: "none" as const, dateMs: null, pending: false, canCancel: false, canResume: false, ended: false };
    if (!customer?.customerId) return none;
    const sub = await currentSubscription(ctx, customer);
    if (!sub) return { ...none, hasBillingAccount: true };
    const pending = sub.controlPendingAt !== undefined;
    const ended = sub.status === "cancelled" || sub.status === "expired";
    const ending = sub.cancelAt !== undefined || ended;
    // Not renewable without ending (a failed renewal, say): claim neither, but still offer cancel.
    const known = ending || sub.controlRenewable !== false;
    const dateMs = known && sub.paidThrough !== undefined && sub.paidThrough > now ? sub.paidThrough : null;
    return {
      hasBillingAccount: true,
      renewal: dateMs === null ? "none" as const : ending ? "ends" as const : "renews" as const,
      dateMs,
      pending,
      canCancel: !pending && !ending,
      canResume: !pending && resumable(sub, await isHeld(ctx, customer), now),
      ended,
    };
  },
});

const operation = v.union(v.literal("cancel"), v.literal("uncancel"), v.literal("portal"));
const code = v.union(v.literal("not_subscribed"), v.literal("on_hold"), v.literal("control_pending"), v.literal("expired"), v.literal("unavailable"));
const refused = (code: "not_subscribed" | "on_hold" | "control_pending" | "expired" | "unavailable") => ({ kind: "refused" as const, code });

export const prepareControl = mutation({
  args: { internalKey: v.string(), mode: billingModeValidator, operation },
  returns: v.union(v.object({ kind: v.literal("refused"), code }), v.object({
    kind: v.literal("call"), subscriptionRef: v.id("billingSubscriptions"), subscriptionId: v.string(), customerId: v.string(), revision: v.number(), writeUntil: v.number(),
  }), v.object({ kind: v.literal("portal"), customerId: v.string() })),
  handler: async (ctx, args) => {
    const identity = await authorize(ctx, args.internalKey);
    const customer = await ownedCustomer(ctx, identity, args.mode);
    if (!customer) return refused("unavailable");
    if (args.operation === "portal") return customer.customerId
      ? { kind: "portal" as const, customerId: customer.customerId } : refused("unavailable");
    const sub = await currentSubscription(ctx, customer);
    if (!sub || !customer.customerId) return refused("not_subscribed");
    if (sub.controlPendingAt !== undefined) return refused("control_pending");
    if (args.operation === "uncancel") {
      const held = await isHeld(ctx, customer);
      if (held) return refused("on_hold");
      if (!resumable(sub, held, Date.now())) return refused("expired");
    }
    const revision = (sub.controlRevision ?? 0) + 1;
    const now = Date.now();
    const writeUntil = now + CONTROL_WRITE_WINDOW_MS;
    await ctx.db.patch("billingSubscriptions", sub._id, {
      controlOperation: args.operation, controlRevision: revision, controlPendingAt: now,
      controlWriteUntil: writeUntil, controlResultAt: undefined,
    });
    // Also covers a route crash before recordControlResult.
    await schedulePollAfterControl(ctx, customer._id, writeUntil);
    return { kind: "call" as const, subscriptionRef: sub._id, subscriptionId: sub.subscriptionId, customerId: customer.customerId, revision, writeUntil };
  },
});

export const recordControlResult = mutation({
  args: { internalKey: v.string(), subscriptionRef: v.id("billingSubscriptions"), revision: v.number(),
    outcome: v.union(v.literal("confirmed"), v.literal("unknown"), v.literal("refused")) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const identity = await authorize(ctx, args.internalKey);
    const sub = await ctx.db.get("billingSubscriptions", args.subscriptionRef);
    const customer = sub && await ctx.db.get("billingCustomers", sub.customerRef);
    if (!customer || customer.ownerTokenIdentifier !== identity.tokenIdentifier || customer.userId !== identity.subject) {
      throw appError("NOT_FOUND", "Billing record not found");
    }
    if (sub!.controlRevision !== args.revision || sub!.controlPendingAt === undefined) throw appError("CONFLICT", "Control state changed");
    if (args.outcome === "refused") await ctx.db.patch("billingSubscriptions", sub!._id, {
      controlOperation: undefined, controlPendingAt: undefined, controlWriteUntil: undefined, controlResultAt: undefined,
    });
    else await ctx.db.patch("billingSubscriptions", sub!._id, { controlResultAt: Date.now() });
    await markPollDue(ctx, customer._id, false);
    return null;
  },
});
