import { v } from "convex/values";

import {
  alertChoice,
  type AlertKind,
  type DeviceAlerts,
  isAuthSecret,
  isPrivateKey,
  isPublicKey,
  isPushEndpoint,
} from "../src/lib/push/rules";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { assertNotDeleted } from "./feedback";

/**
 * The browsers a person turned alerts on in, so runs can reach them while
 * Codenaya is closed (ADR 0021). `pushSend.ts` does the sending.
 */

/** Most devices for one person; a new one replaces the one seen longest ago. */
const MAX_DEVICES = 10;
/** How long a push service keeps trying to reach a device that is off. */
const DELIVER_WITHIN_MS = 24 * 60 * 60 * 1000;

const alertFields = { needsYou: v.boolean(), finished: v.boolean(), failed: v.boolean() };
export const alertKindValidator = v.union(v.literal("needsYou"), v.literal("finished"), v.literal("failed"), v.literal("waitOver"));

/** The key pair this deployment signs with, or null: then alerts are off everywhere. */
export function readPushKeys() {
  const publicKey = process.env.WEB_PUSH_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.WEB_PUSH_PRIVATE_KEY?.trim() ?? "";
  return isPublicKey(publicKey) && isPrivateKey(privateKey) ? { publicKey, privateKey } : null;
}

const byEndpoint = (ctx: QueryCtx | MutationCtx, endpoint: string) =>
  ctx.db
    .query("pushSubscriptions")
    .withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint))
    .unique();

const devicesOf = (ctx: QueryCtx | MutationCtx, userId: string) =>
  ctx.db
    .query("pushSubscriptions")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    // One more than `save` leaves, so it can see that there is one too many.
    .take(MAX_DEVICES + 1);

const alertsOf = ({ needsYou, finished, failed }: Doc<"pushSubscriptions">): DeviceAlerts => ({
  needsYou,
  finished,
  failed,
});

/** The key a browser subscribes with (null = alerts are not set up) and what this browser gets, if it is the caller's. */
export const getDevice = query({
  args: { endpoint: v.optional(v.string()) },
  returns: v.object({
    publicKey: v.union(v.string(), v.null()),
    alerts: v.union(v.object(alertFields), v.null()),
  }),
  handler: async (ctx, { endpoint }) => {
    const identity = await verifyAuth(ctx);
    const row = endpoint ? await byEndpoint(ctx, endpoint) : null;
    return {
      publicKey: readPushKeys()?.publicKey ?? null,
      alerts: row?.userId === identity.subject ? alertsOf(row) : null,
    };
  },
});

/** Turns alerts on for this browser, or changes which ones it gets. */
export const save = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string(), ...alertFields },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { subject: userId } = await verifyAuth(ctx);
    await assertNotDeleted(ctx, userId);
    if (!isPushEndpoint(args.endpoint) || !isPublicKey(args.p256dh) || !isAuthSecret(args.auth)) {
      throw appError("INVALID_ARGUMENT", "This browser's alerts service is not supported.");
    }

    const row = await byEndpoint(ctx, args.endpoint);
    // One browser is one person's: whoever signs in next and turns alerts on
    // takes it over. Only the browser itself knows both keys, so an address
    // that leaked is not enough to take someone's alerts away.
    if (row && row.userId !== userId && (row.p256dh !== args.p256dh || row.auth !== args.auth)) {
      throw appError("FORBIDDEN", "Alerts for this browser belong to another account.");
    }
    const fields = { ...args, userId, updatedAt: Date.now() };
    if (row) await ctx.db.replace("pushSubscriptions", row._id, fields);
    else await ctx.db.insert("pushSubscriptions", fields);

    const devices = await devicesOf(ctx, userId);
    if (devices.length > MAX_DEVICES) {
      const oldest = devices
        .filter((device) => device.endpoint !== args.endpoint)
        .reduce((a, b) => (b.updatedAt < a.updatedAt ? b : a));
      await ctx.db.delete("pushSubscriptions", oldest._id);
    }
    return null;
  },
});

/** Turns alerts off for this browser. Nothing happens when it is not the caller's. */
export const remove = mutation({
  args: { endpoint: v.string() },
  returns: v.null(),
  handler: async (ctx, { endpoint }) => {
    const identity = await verifyAuth(ctx);
    const row = await byEndpoint(ctx, endpoint);
    if (row?.userId === identity.subject) await ctx.db.delete("pushSubscriptions", row._id);
    return null;
  },
});

/**
 * Tells the project's owner, on each device that wants this kind. Scheduled in
 * the caller's transaction, so it goes out once if that commits and never if
 * not. An alert that can't be scheduled must not undo what it is about.
 */
export async function scheduleAlert(
  ctx: MutationCtx,
  projectId: Id<"projects">,
  kind: AlertKind,
  expiresAt = Date.now() + DELIVER_WITHIN_MS,
): Promise<void> {
  if (!readPushKeys()) return;
  try {
    const project = await ctx.db.get("projects", projectId);
    if (!project || project.deletingAt !== undefined) return;
    const devices = await devicesOf(ctx, project.ownerId);
    if (!devices.some((device) => device[alertChoice(kind)])) return;
    await ctx.scheduler.runAfter(0, internal.pushSend.send, { userId: project.ownerId, projectId, kind, expiresAt });
  } catch (error) {
    console.error("[push] alert not scheduled:", error instanceof Error ? error.name : "unknown error");
  }
}

/** Read again when sending: a device turned off or taken over since then gets nothing. */
export const targets = internalQuery({
  args: { userId: v.string(), kind: alertKindValidator },
  returns: v.array(
    v.object({ id: v.id("pushSubscriptions"), endpoint: v.string(), p256dh: v.string(), auth: v.string() }),
  ),
  handler: async (ctx, { userId, kind }) =>
    (await devicesOf(ctx, userId))
      .filter((device) => device[alertChoice(kind)])
      .map(({ _id: id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth })),
});

/** The push service says this subscription is gone for good. */
export const removeDead = internalMutation({
  args: { id: v.id("pushSubscriptions") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get("pushSubscriptions", id)) await ctx.db.delete("pushSubscriptions", id);
    return null;
  },
});
