import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";

/**
 * Previews paused instead of killed when their owner leaves (#361). A paused sandbox has no
 * time limit at the provider, so its row is written before the pause and goes only once a
 * kill is known to have worked: no crash can leave one paused for good.
 *
 * pausing -> paused -> awake (its owner came back) -> pausing ... A row whose `killAt` has
 * passed is out of use, and the sweep kills its sandbox.
 */

/** Paused previews one user can have; the oldest makes room. */
export const MAX_PAUSED_PREVIEWS = 3;
export const PAUSED_PREVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Longer than any session (one hour), so a row that outlives its sandbox kills nothing in use. */
const AWAKE_TTL_MS = 2 * 60 * 60 * 1000;

/** More than one owner or project has in use: newest first, so the paused ones come before the awake. */
const MAX_ROWS = 20;
/** Due rows one sweep reads per state; the next sweep takes the rest. */
const SWEEP_BATCH = 25;

const isPaused = ({ state }: Doc<"pausedPreviews">) => state !== "awake";

const bySandbox = (ctx: QueryCtx, sandboxId: string) =>
  ctx.db.query("pausedPreviews").withIndex("by_sandboxId", (q) => q.eq("sandboxId", sandboxId)).unique();

/** A project's paused previews that can still be woken. */
const pausedOf = async (ctx: QueryCtx, projectId: Id<"projects">) => {
  const rows = await ctx.db
    .query("pausedPreviews")
    .withIndex("by_projectId_and_killAt", (q) => q.eq("projectId", projectId).gt("killAt", Date.now()))
    .order("desc")
    .take(MAX_ROWS);
  return rows.filter(isPaused);
};

const expire = (ctx: MutationCtx, rows: Doc<"pausedPreviews">[]) =>
  Promise.all(rows.map(({ _id }) => ctx.db.patch("pausedPreviews", _id, { killAt: 0 })));

/** A project's env changed or it is being deleted: what is paused holds the old values. */
export const expirePausedPreviews = async (ctx: MutationCtx, projectId: Id<"projects">) => {
  await expire(ctx, await pausedOf(ctx, projectId));
};

/**
 * Before the pause. False for a leave that is not the sandbox's latest boot's: a second one, or
 * one that arrives after a newer boot woke the sandbox. `createdBootId` is the sandbox's own tag.
 */
export const startPause = mutation({
  args: {
    internalKey: v.string(),
    ownerId: v.string(),
    projectId: v.string(),
    sandboxId: v.string(),
    bootId: v.string(),
    createdBootId: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, ownerId, projectId: id, sandboxId, bootId, createdBootId }) => {
    validateInternalKey(internalKey);
    const row = await bySandbox(ctx, sandboxId);
    if (row ? row.state !== "awake" || row.bootId !== bootId : bootId !== createdBootId) return false;
    const { _id: projectId } = await getOwnedProject(ctx, id as Id<"projects">, ownerId);

    await expirePausedPreviews(ctx, projectId);
    const paused = { ownerId, projectId, sandboxId, bootId, state: "pausing" as const, killAt: Date.now() + PAUSED_PREVIEW_TTL_MS };
    if (row) await ctx.db.replace("pausedPreviews", row._id, paused);
    else await ctx.db.insert("pausedPreviews", paused);

    const owned = await ctx.db
      .query("pausedPreviews")
      .withIndex("by_ownerId_and_killAt", (q) => q.eq("ownerId", ownerId).gt("killAt", Date.now()))
      .order("desc")
      .take(MAX_ROWS);
    await expire(ctx, owned.filter(isPaused).slice(MAX_PAUSED_PREVIEWS));
    return true;
  },
});

/** After the pause. False when the row went out of use meanwhile, so the caller kills the sandbox. */
export const finishPause = mutation({
  args: { internalKey: v.string(), sandboxId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, sandboxId }) => {
    validateInternalKey(internalKey);
    const row = await bySandbox(ctx, sandboxId);
    if (row?.state !== "pausing" || row.killAt <= Date.now()) return false;
    await ctx.db.patch("pausedPreviews", row._id, { state: "paused" });
    return true;
  },
});

/** The sandbox a boot of this project could wake. It changes nothing. */
export const getPaused = query({
  args: { internalKey: v.string(), ownerId: v.string(), projectId: v.id("projects") },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { internalKey, ownerId, projectId }) => {
    validateInternalKey(internalKey);
    await getOwnedProject(ctx, projectId, ownerId);
    return (await pausedOf(ctx, projectId))[0]?.sandboxId ?? null;
  },
});

/** Takes a paused preview for boot `bootId`. One transaction, so of two tabs only one gets it. */
export const claim = mutation({
  args: {
    internalKey: v.string(),
    ownerId: v.string(),
    projectId: v.id("projects"),
    sandboxId: v.string(),
    bootId: v.string(),
  },
  returns: v.union(v.literal("claimed"), v.literal("pausing"), v.literal("gone")),
  handler: async (ctx, { internalKey, ownerId, projectId, sandboxId, bootId }) => {
    validateInternalKey(internalKey);
    await getOwnedProject(ctx, projectId, ownerId);
    const row = (await pausedOf(ctx, projectId)).find((paused) => paused.sandboxId === sandboxId);
    if (!row) return "gone";
    if (row.state === "pausing") return "pausing";
    await ctx.db.patch("pausedPreviews", row._id, { state: "awake", bootId, killAt: Date.now() + AWAKE_TTL_MS });
    return "claimed";
  },
});

/** For a Restart, or a boot on the user's own account: the paused preview won't be used again. */
export const discard = mutation({
  args: { internalKey: v.string(), ownerId: v.string(), projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, { internalKey, ownerId, projectId }) => {
    validateInternalKey(internalKey);
    await getOwnedProject(ctx, projectId, ownerId);
    await expirePausedPreviews(ctx, projectId);
    return null;
  },
});

/** Sandboxes to kill, longest due first. `all`: pausing was turned off, so every paused one too. */
export const listDue = query({
  args: { internalKey: v.string(), all: v.boolean() },
  returns: v.array(v.string()),
  handler: async (ctx, { internalKey, all }) => {
    validateInternalKey(internalKey);
    const pages = await Promise.all(
      (["pausing", "paused", "awake"] as const).map((state) =>
        ctx.db
          .query("pausedPreviews")
          .withIndex("by_state_and_killAt", (q) =>
            q.eq("state", state).lte("killAt", all && state !== "awake" ? Number.MAX_SAFE_INTEGER : Date.now()))
          .take(SWEEP_BATCH),
      ),
    );
    return pages.flat().map(({ sandboxId }) => sandboxId);
  },
});

/** A kill's outcome. A failed one stays due, behind the others. */
export const recordKill = mutation({
  args: { internalKey: v.string(), sandboxId: v.string(), killed: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { internalKey, sandboxId, killed }) => {
    validateInternalKey(internalKey);
    const row = await bySandbox(ctx, sandboxId);
    if (!row) return null;
    if (killed) await ctx.db.delete("pausedPreviews", row._id);
    else await ctx.db.patch("pausedPreviews", row._id, { killAt: Date.now() });
    return null;
  },
});
