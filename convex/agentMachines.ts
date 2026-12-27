import { v } from "convex/values";

import { AGENT_MACHINE_TTL_MS, MAX_AGENT_MACHINES } from "../src/features/agent-machine/machine";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import schema from "./schema";

/**
 * The private machines that run Claude Code, one per user and project (ADR 0026). A row says where a
 * machine is and whether its user signed in there, never as whom or with what.
 *
 * It is written before the sandbox is made and goes only once a kill is known to have worked, so no crash
 * can leave a machine that nobody knows of. From `deleteAt` on it is out of use, and the sweep deletes it.
 */

/** A row without a sandbox after this long is a start that failed. Longer than any start. */
const CREATE_MS = 10 * 60 * 1000;
/** Due rows one sweep takes; the next takes the rest. */
const SWEEP_BATCH = 25;

const machineDoc = schema.tables.agentMachines.validator.extend({
  _id: v.id("agentMachines"),
  _creationTime: v.number(),
});
const ownerArgs = { internalKey: v.string(), ownerId: v.string(), projectId: v.string() };
const machineArgs = { internalKey: v.string(), machineId: v.id("agentMachines") };

const isLive = ({ deleteAt }: Doc<"agentMachines">) => deleteAt > Date.now();

const ofProject = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db.query("agentMachines").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).unique();

/** The project's machine, for its owner only; throws NOT_FOUND for anyone else. */
const ownedMachine = async (ctx: QueryCtx, { ownerId, projectId }: { ownerId: string; projectId: string }) => {
  const project = await getOwnedProject(ctx, projectId as Id<"projects">, ownerId);
  const row = await ofProject(ctx, project._id);
  return row?.ownerId === ownerId ? row : null;
};

/** A project is being deleted: its machine, and the sign-in on it, go too. */
export const expireAgentMachine = async (ctx: MutationCtx, projectId: Id<"projects">) => {
  const row = await ofProject(ctx, projectId);
  if (row) await ctx.db.patch("agentMachines", row._id, { deleteAt: 0 });
};

/** The caller's machines, for the settings page. */
export const list = query({
  args: {},
  returns: v.array(v.object({
    projectId: v.id("projects"),
    projectName: v.string(),
    signedIn: v.optional(v.boolean()),
    checkedAt: v.optional(v.number()),
    lastUsedAt: v.number(),
    deleteAt: v.number(),
  })),
  handler: async (ctx) => {
    const { subject } = await verifyAuth(ctx);
    // Bounded by `reserve`.
    const rows = await ctx.db.query("agentMachines").withIndex("by_ownerId", (q) => q.eq("ownerId", subject)).take(MAX_AGENT_MACHINES);
    const machines = await Promise.all(rows.filter((row) => isLive(row) && row.sandboxId).map(async (row) => {
      const project = await ctx.db.get("projects", row.projectId);
      const { projectId, signedIn, checkedAt, lastUsedAt, deleteAt } = row;
      return project && { projectId, projectName: project.name, signedIn, checkedAt, lastUsedAt, deleteAt };
    }));
    return machines.filter((machine) => machine !== null);
  },
});

/** The project's machine in use, null when it has none. `internalKey` only. */
export const find = query({
  args: ownerArgs,
  returns: v.union(machineDoc, v.null()),
  handler: async (ctx, { internalKey, ...owner }) => {
    validateInternalKey(internalKey);
    const row = await ownedMachine(ctx, owner);
    return row && isLive(row) ? row : null;
  },
});

/** Before a sandbox is made for the project. Throws CONFLICT when it has a machine, also one being made or deleted. */
export const reserve = mutation({
  args: { ...ownerArgs, ...schema.tables.agentMachines.validator.pick("provider", "connectionId").fields },
  returns: v.id("agentMachines"),
  handler: async (ctx, { internalKey, ownerId, projectId, provider, connectionId }) => {
    validateInternalKey(internalKey);
    if (await ownedMachine(ctx, { ownerId, projectId })) throw appError("CONFLICT", "This project's machine is being made or deleted");
    // Those being deleted count: until that worked they still exist.
    const rows = await ctx.db.query("agentMachines").withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId)).take(MAX_AGENT_MACHINES);
    if (rows.length === MAX_AGENT_MACHINES) throw appError("LIMIT_EXCEEDED", "Too many machines");
    const now = Date.now();
    return ctx.db.insert("agentMachines", {
      ownerId, projectId: projectId as Id<"projects">, provider, connectionId, lastUsedAt: now, deleteAt: now + CREATE_MS,
    });
  },
});

/** Its sandbox was made, or it was opened again. False when it was deleted meanwhile. */
export const recordOpen = mutation({
  args: { ...machineArgs, sandboxId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, machineId, sandboxId }) => {
    validateInternalKey(internalKey);
    const row = await ctx.db.get("agentMachines", machineId);
    if (!row || !isLive(row)) return false;
    const now = Date.now();
    await ctx.db.patch("agentMachines", machineId, { sandboxId, lastUsedAt: now, deleteAt: now + AGENT_MACHINE_TTL_MS });
    return true;
  },
});

/** Whether Claude Code says it is signed in. */
export const recordSignIn = mutation({
  args: { ...machineArgs, signedIn: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { internalKey, machineId, signedIn }) => {
    validateInternalKey(internalKey);
    if (await ctx.db.get("agentMachines", machineId)) await ctx.db.patch("agentMachines", machineId, { signedIn, checkedAt: Date.now() });
    return null;
  },
});

/** Takes a machine out of use, before its sandbox is killed. Null when the project has none. */
export const beginDelete = mutation({
  args: ownerArgs,
  returns: v.union(machineDoc, v.null()),
  handler: async (ctx, { internalKey, ...owner }) => {
    validateInternalKey(internalKey);
    const row = await ownedMachine(ctx, owner);
    if (row) await ctx.db.patch("agentMachines", row._id, { deleteAt: 0 });
    return row;
  },
});

/** Machines to delete. `all`: the switch is off, so every one. */
export const listDue = query({
  args: { internalKey: v.string(), all: v.boolean() },
  returns: v.array(machineDoc),
  handler: async (ctx, { internalKey, all }) => {
    validateInternalKey(internalKey);
    return ctx.db
      .query("agentMachines")
      .withIndex("by_deleteAt", (q) => (all ? q : q.lte("deleteAt", Date.now())))
      .take(SWEEP_BATCH);
  },
});

/** After a kill. A failed one stays due, behind the others. */
export const recordDelete = mutation({
  args: { ...machineArgs, isDeleted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { internalKey, machineId, isDeleted }) => {
    validateInternalKey(internalKey);
    if (!(await ctx.db.get("agentMachines", machineId))) return null;
    if (isDeleted) await ctx.db.delete("agentMachines", machineId);
    else await ctx.db.patch("agentMachines", machineId, { deleteAt: Date.now() });
    return null;
  },
});
