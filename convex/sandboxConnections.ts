import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import schema, { keyStatusValidator, sandboxChoiceValidator, sealedKeyFields } from "./schema";

/**
 * Sandbox provider accounts users bring themselves. Keys are tested, sealed and
 * opened by the Next.js server only; these functions store ciphertext. `list`,
 * `setDefault` and `setProjectChoice` are for the browser, the rest take the
 * internal key and the user whose connection it must be.
 */

/** Connections a user can have; ones being removed count only towards `MAX_WITH_REMOVALS`. */
export const MAX_SANDBOX_CONNECTIONS = 5;

/** With the ones being removed, so that nobody can fill the sweep's queue for everyone else. */
const MAX_WITH_REMOVALS = 10;

/** Connections being removed that one sweep takes. */
const REMOVAL_BATCH = 10;

/** How long a template build may take, tested; ours take 60 to 87 s. */
export const TEMPLATE_BUILD_LIMIT_MS = 20 * 60_000;

/** `errorCode` reaches the browser, so provider error text (which may quote a key) is refused. */
const ERROR_CODE = /^[a-z_]{1,40}$/;

const { validator } = schema.tables.sandboxConnections;

/** The only fields the browser gets. An allowlist, so a new field can't leak by default. */
const summaryValidator = validator
  .pick("provider", "label", "workspace", "maskedPreview", "status", "errorCode", "isDefault", "lastTestedAt", "lastUsedAt")
  .extend({
    _id: v.id("sandboxConnections"),
    /** Whether it can run projects. */
    isReady: v.boolean(),
    /** The recipe of the template in use. */
    recipeVersion: v.optional(v.number()),
    /** The build under way or that failed, also while an older template is in use. */
    build: v.optional(v.object({
      state: v.union(v.literal("building"), v.literal("failed")),
      step: v.union(v.literal("creating"), v.literal("building"), v.literal("testing")),
      errorCode: v.optional(v.string()),
    })),
  });

const toSummary = (row: Doc<"sandboxConnections">) => ({
  _id: row._id,
  provider: row.provider,
  label: row.label,
  workspace: row.workspace,
  maskedPreview: row.maskedPreview,
  status: row.status,
  errorCode: row.errorCode,
  isDefault: row.isDefault,
  lastTestedAt: row.lastTestedAt,
  lastUsedAt: row.lastUsedAt,
  isReady: row.template !== undefined,
  recipeVersion: row.template?.recipeVersion,
  build: row.templateBuild && {
    state: row.templateBuild.state,
    step: row.templateBuild.step,
    errorCode: row.templateBuild.errorCode,
  },
});

const getLiveConnections = (ctx: QueryCtx, userId: string) =>
  ctx.db
    .query("sandboxConnections")
    .withIndex("by_userId_and_removingAt", (q) => q.eq("userId", userId).eq("removingAt", undefined))
    .take(MAX_SANDBOX_CONNECTIONS);

/** The user's connection, being removed or not. Null when malformed, missing or someone else's. */
async function getOwnedConnectionOrNull(ctx: QueryCtx, id: string, userId: string) {
  const connectionId = ctx.db.normalizeId("sandboxConnections", id);
  const row = connectionId && (await ctx.db.get("sandboxConnections", connectionId));
  return row && row.userId === userId ? row : null;
}

async function getLiveConnectionOrNull(ctx: QueryCtx, id: string, userId: string) {
  const row = await getOwnedConnectionOrNull(ctx, id, userId);
  return row?.removingAt === undefined ? row : null;
}

function assertFound<T>(row: T | null): T {
  if (!row) throw appError("NOT_FOUND", "Sandbox connection not found");
  return row;
}

/** Account deletion: the user's connections stop working now, their rows go once cleaned up. */
export async function markConnectionsRemoving(ctx: MutationCtx, userId: string, now: number) {
  for (const row of await getLiveConnections(ctx, userId)) {
    await markRemoving(ctx, row, now);
  }
}

/**
 * The connection stops working now. The sweep stops its sandboxes, then deletes it. `sweptAt`
 * puts it behind the rows already waiting, tried or not: a flood of removals can't pass them.
 */
const markRemoving = (ctx: MutationCtx, row: Doc<"sandboxConnections">, now: number) =>
  ctx.db.patch("sandboxConnections", row._id, { removingAt: now, sweptAt: now, isDefault: false, updatedAt: now });

/**
 * What is left of the templates when the key changes. The new key may open another account,
 * so nothing is ready until a build is asked for again; that one first looks for this template.
 */
const templateAfterKeyChange = (row: Doc<"sandboxConnections">): Pick<Doc<"sandboxConnections">, "template" | "templateBuild"> => {
  const { template, templateBuild: build } = row;
  const known = build?.buildId || !template ? build : { ...template, attemptId: "", step: "building" as const, expiresAt: 0 };
  return { template: undefined, templateBuild: known && { ...known, state: "failed", errorCode: "key_changed" } };
};

// ─── Browser ───

/** The signed-in user's connections, newest first. */
export const list = query({
  args: {},
  returns: v.array(summaryValidator),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    return (await getLiveConnections(ctx, identity.subject)).reverse().map(toSummary);
  },
});

/** Makes one connection the default for projects without their own choice; null means Codenaya's account. */
export const setDefault = mutation({
  args: { connectionId: v.union(v.id("sandboxConnections"), v.null()) },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const identity = await verifyAuth(ctx);
    if (connectionId) assertFound(await getLiveConnectionOrNull(ctx, connectionId, identity.subject));

    for (const row of await getLiveConnections(ctx, identity.subject)) {
      const isDefault = row._id === connectionId;
      if (row.isDefault !== isDefault) {
        await ctx.db.patch("sandboxConnections", row._id, { isDefault, updatedAt: Date.now() });
      }
    }
    return null;
  },
});

/** Sets where the project's sandboxes run; no choice follows the owner's default. */
export const setProjectChoice = mutation({
  args: { projectId: v.id("projects"), choice: v.optional(sandboxChoiceValidator) },
  returns: v.null(),
  handler: async (ctx, { projectId, choice }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    if (choice && choice !== "platform") {
      assertFound(await getLiveConnectionOrNull(ctx, choice, identity.subject));
    }

    await ctx.db.patch("projects", projectId, { sandboxChoice: choice, updatedAt: Date.now() });
    return null;
  },
});

// ─── Our server (internal key) ───

const serverArgs = { internalKey: v.string(), userId: v.string() };
// A string, because it can come from a URL or a sandbox id.
const connectionArgs = { ...serverArgs, connectionId: v.string() };

/** Stores a connection whose key was just tested. */
export const create = mutation({
  args: {
    ...serverArgs,
    ...validator.pick("provider", "label", "workspace").fields,
    ...sealedKeyFields,
  },
  returns: v.id("sandboxConnections"),
  handler: async (ctx, { internalKey, ...args }) => {
    validateInternalKey(internalKey);

    // The test before this takes seconds. If the account was deleted meanwhile,
    // its connections are already marked and nothing would remove this one.
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", args.userId))
      .unique();
    if (user?.deletedAt !== undefined) throw appError("NOT_FOUND", "User not found");

    // Live ones come first in the index.
    const rows = await ctx.db
      .query("sandboxConnections")
      .withIndex("by_userId_and_removingAt", (q) => q.eq("userId", args.userId))
      .take(MAX_WITH_REMOVALS);
    if (rows.filter(({ removingAt }) => removingAt === undefined).length >= MAX_SANDBOX_CONNECTIONS) {
      throw appError("LIMIT_EXCEEDED", `You can connect up to ${MAX_SANDBOX_CONNECTIONS} sandbox accounts`);
    }
    if (rows.length >= MAX_WITH_REMOVALS) {
      throw appError("LIMIT_EXCEEDED", "Removed sandbox accounts are still being cleaned up", { reason: "removals_pending" });
    }

    const now = Date.now();
    return await ctx.db.insert("sandboxConnections", {
      ...args,
      status: "active",
      isDefault: false,
      lastTestedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/**
 * Renames a connection, or replaces its key (and workspace) with one that was just tested.
 * Go through `replaceConnectionKey` on our server for a key: it first stops what the old one started.
 */
export const update = mutation({
  args: {
    ...connectionArgs,
    label: v.optional(v.string()),
    // All or nothing: fields of two sealed bundles never open together.
    // `replaces` is the `secretRef` of the key whose sandboxes were just stopped.
    key: v.optional(v.object({ ...sealedKeyFields, workspace: v.optional(v.string()), replaces: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, connectionId, userId, label, key }) => {
    validateInternalKey(internalKey);
    const row = assertFound(await getLiveConnectionOrNull(ctx, connectionId, userId));
    const { replaces, ...sealed } = key ?? { replaces: undefined };
    if (key && replaces !== row.secretRef) throw appError("CONFLICT", "The key was replaced meanwhile");
    // `markTested` tells keys apart by it.
    if (key?.secretRef === row.secretRef) throw appError("INVALID_ARGUMENT", "A new key needs a new secretRef");

    const now = Date.now();
    await ctx.db.patch("sandboxConnections", row._id, {
      ...(label === undefined ? {} : { label }),
      ...(key && {
        ...sealed,
        // Named, so values the new key doesn't have are cleared.
        workspace: key.workspace,
        fingerprint: key.fingerprint,
        ...templateAfterKeyChange(row),
        status: "active" as const,
        errorCode: undefined,
        keyChangedAt: now,
        lastTestedAt: now,
      }),
      updatedAt: now,
    });
    return null;
  },
});

const sealedRow = validator.extend({ _id: v.id("sandboxConnections"), _creationTime: v.number() });

/** The sealed row for starting or reaching a sandbox. Null when missing, being removed or not the user's. */
export const getSealed = query({
  args: connectionArgs,
  returns: v.union(sealedRow, v.null()),
  handler: async (ctx, { internalKey, connectionId, userId }) => {
    validateInternalKey(internalKey);
    return await getLiveConnectionOrNull(ctx, connectionId, userId);
  },
});

/** Every connection the user can use, sealed, to look for a sandbox on each. */
export const listSealed = query({
  args: serverArgs,
  returns: v.array(sealedRow),
  handler: async (ctx, { internalKey, userId }) => {
    validateInternalKey(internalKey);
    return await getLiveConnections(ctx, userId);
  },
});

/**
 * The sealed row for killing a sandbox named in one of our own rows, also while the
 * connection is being removed. It checks no user, so never pass an id a client sent.
 */
export const getForCleanup = query({
  args: { internalKey: v.string(), connectionId: v.string() },
  returns: v.union(sealedRow, v.null()),
  handler: async (ctx, { internalKey, connectionId }) => {
    validateInternalKey(internalKey);
    const id = ctx.db.normalizeId("sandboxConnections", connectionId);
    return id && (await ctx.db.get("sandboxConnections", id));
  },
});

/**
 * Where to start a sandbox: the project's setting, then the owner's default,
 * then Codenaya's account. Without a project, the user's default. A pinned
 * connection that can't be used is "unavailable": callers must report it and
 * never use Codenaya's account instead. `status` may be "invalid".
 */
export const resolve = query({
  args: { ...serverArgs, projectId: v.optional(v.id("projects")) },
  returns: v.union(
    v.object({ kind: v.literal("platform") }),
    v.object({ kind: v.literal("unavailable") }),
    validator.pick("provider", "status").extend({
      kind: v.literal("connection"),
      connectionId: v.id("sandboxConnections"),
    }),
  ),
  handler: async (ctx, { internalKey, userId, projectId }) => {
    validateInternalKey(internalKey);
    const choice = projectId && (await getOwnedProject(ctx, projectId, userId)).sandboxChoice;
    if (choice === "platform") return { kind: "platform" as const };

    const row = choice
      ? await getLiveConnectionOrNull(ctx, choice, userId)
      : (await getLiveConnections(ctx, userId)).find((connection) => connection.isDefault);
    if (!row) return { kind: choice ? ("unavailable" as const) : ("platform" as const) };
    return { kind: "connection" as const, connectionId: row._id, provider: row.provider, status: row.status };
  },
});

/**
 * Records a test result, or that the provider rejected the key ("invalid").
 * `secretRef` is the tested key's, from `getSealed`: a result that arrives after
 * the key was replaced is dropped, because it says nothing about the new key.
 */
export const markTested = mutation({
  args: {
    ...connectionArgs,
    secretRef: v.string(),
    status: keyStatusValidator,
    errorCode: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, connectionId, userId, secretRef, status, errorCode }) => {
    validateInternalKey(internalKey);
    if (errorCode !== undefined && !ERROR_CODE.test(errorCode)) {
      throw appError("INVALID_ARGUMENT", "errorCode must be a snake_case code");
    }
    const row = assertFound(await getLiveConnectionOrNull(ctx, connectionId, userId));
    if (row.secretRef !== secretRef) return null;

    const now = Date.now();
    await ctx.db.patch("sandboxConnections", row._id, { status, errorCode, lastTestedAt: now, updatedAt: now });
    return null;
  },
});

/**
 * Starts an attempt to build our template in the user's account, for the caller to run.
 * "building": one is under way. "ready": this recipe is already in use. `name` is new, and
 * is saved here, before any template is created under it. An earlier attempt's build of the
 * same recipe is taken over, name included, since it may still be running.
 */
export const beginTemplateBuild = mutation({
  args: { ...connectionArgs, attemptId: v.string(), name: v.string(), recipeVersion: v.number() },
  returns: v.union(v.literal("started"), v.literal("building"), v.literal("ready")),
  handler: async (ctx, { internalKey, connectionId, userId, attemptId, name, recipeVersion }) => {
    validateInternalKey(internalKey);
    const row = assertFound(await getLiveConnectionOrNull(ctx, connectionId, userId));
    if (row.template?.recipeVersion === recipeVersion) return "ready" as const;
    const earlier = row.templateBuild;
    if (earlier?.state === "building") return "building" as const;

    const isTakenOver = earlier?.buildId !== undefined && earlier.recipeVersion === recipeVersion;
    await ctx.db.patch("sandboxConnections", row._id, {
      templateBuild: {
        ...(isTakenOver ? { name: earlier.name, templateId: earlier.templateId, buildId: earlier.buildId } : { name }),
        attemptId,
        recipeVersion,
        state: "building",
        step: "creating",
        expiresAt: Date.now() + TEMPLATE_BUILD_LIMIT_MS,
      },
      updatedAt: Date.now(),
    });
    // Also ends an attempt whose job was lost, which nothing else would.
    await ctx.scheduler.runAfter(TEMPLATE_BUILD_LIMIT_MS, internal.sandboxConnections.expireTemplateBuild, { connectionId: row._id, attemptId });
    return "started" as const;
  },
});

/** The connection while `attemptId` is its build under way. */
function getBuildingOrNull(row: Doc<"sandboxConnections"> | null, attemptId: string) {
  const build = row?.removingAt === undefined ? row?.templateBuild : undefined;
  return row && build?.state === "building" && build.attemptId === attemptId ? { row, build } : null;
}

/**
 * Records how far an attempt got. False, and nothing saved, when it is no longer the
 * connection's: it ended, the connection is being removed, or `secretRef`, the key the
 * job used, was replaced.
 */
export const updateTemplateBuild = mutation({
  args: {
    ...connectionArgs,
    attemptId: v.string(),
    secretRef: v.string(),
    change: v.union(
      // A name for a new template, in place of one that can't be used.
      v.object({ to: v.literal("renamed"), name: v.string() }),
      v.object({ to: v.literal("created"), templateId: v.string(), buildId: v.string() }),
      v.object({ to: v.literal("testing") }),
      v.object({ to: v.literal("ready") }),
      // `isBuildOver`: the build can't be used or taken over any more.
      v.object({ to: v.literal("failed"), errorCode: v.string(), isBuildOver: v.boolean() }),
    ),
  },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, connectionId, userId, attemptId, secretRef, change }) => {
    validateInternalKey(internalKey);
    if (change.to === "failed" && !ERROR_CODE.test(change.errorCode)) {
      throw appError("INVALID_ARGUMENT", "errorCode must be a snake_case code");
    }
    const current = getBuildingOrNull(await getOwnedConnectionOrNull(ctx, connectionId, userId), attemptId);
    if (!current || current.row.secretRef !== secretRef) return false;

    const { row, build } = current;
    const save = (fields: Pick<Partial<Doc<"sandboxConnections">>, "template" | "templateBuild" | "status" | "errorCode">) =>
      ctx.db.patch("sandboxConnections", row._id, { ...fields, updatedAt: Date.now() });
    const noIds = { templateId: undefined, buildId: undefined };
    switch (change.to) {
      case "renamed":
        await save({ templateBuild: { ...build, ...noIds, name: change.name } });
        break;
      case "created":
        // Two runs of one attempt: only the first one's build may start.
        if (build.buildId !== undefined && build.buildId !== change.buildId) return false;
        await save({ templateBuild: { ...build, step: "building", templateId: change.templateId, buildId: change.buildId } });
        break;
      case "testing":
        await save({ templateBuild: { ...build, step: "testing" } });
        break;
      case "ready": {
        const { name, templateId, buildId, recipeVersion } = build;
        if (!templateId || !buildId) throw appError("CONFLICT", "The template was not created");
        // The key just built and ran it, whatever an earlier answer said about the key.
        await save({ template: { name, templateId, buildId, recipeVersion }, templateBuild: undefined, status: "active", errorCode: undefined });
        break;
      }
      case "failed":
        await save({
          templateBuild: { ...build, ...(change.isBuildOver && noIds), state: "failed", errorCode: change.errorCode },
          ...(change.errorCode === "key_rejected" && { status: "invalid", errorCode: change.errorCode }),
        });
        break;
    }
    return true;
  },
});

/** Ends an attempt that ran out of time. Its build may still be running, so the ids stay. */
export const expireTemplateBuild = internalMutation({
  args: { connectionId: v.id("sandboxConnections"), attemptId: v.string() },
  returns: v.null(),
  handler: async (ctx, { connectionId, attemptId }) => {
    const current = getBuildingOrNull(await ctx.db.get("sandboxConnections", connectionId), attemptId);
    if (current) {
      const templateBuild = { ...current.build, state: "failed" as const, errorCode: "timed_out" };
      await ctx.db.patch("sandboxConnections", connectionId, { templateBuild, updatedAt: Date.now() });
    }
    return null;
  },
});

/**
 * Drops the template in use when the account no longer has it, so that the user can ask for a build
 * again. Only if it is still `buildId`. That build first looks for this template, in case it is there after all.
 */
export const clearTemplate = mutation({
  args: { ...connectionArgs, buildId: v.string() },
  returns: v.null(),
  handler: async (ctx, { internalKey, connectionId, userId, buildId }) => {
    validateInternalKey(internalKey);
    const row = assertFound(await getLiveConnectionOrNull(ctx, connectionId, userId));
    if (row.template?.buildId !== buildId) return null;
    await ctx.db.patch("sandboxConnections", row._id, {
      template: undefined,
      templateBuild: row.templateBuild ?? {
        ...row.template, attemptId: "", state: "failed", step: "building", errorCode: "template_missing", expiresAt: 0,
      },
      updatedAt: Date.now(),
    });
    return null;
  },
});

/** Records that a sandbox started on the connection, for the settings page. */
export const markUsed = mutation({
  args: connectionArgs,
  returns: v.null(),
  handler: async (ctx, { internalKey, connectionId, userId }) => {
    validateInternalKey(internalKey);
    const row = assertFound(await getLiveConnectionOrNull(ctx, connectionId, userId));
    await ctx.db.patch("sandboxConnections", row._id, { lastUsedAt: Date.now() });
    return null;
  },
});

/**
 * Takes the connection out of use. The row, and so the key, stays until its
 * sandboxes are stopped and `finishRemoval` runs. Safe to repeat: the first
 * `removingAt` is kept, because the cleanup deadline counts from it.
 * `wasDefault` means this call took away the owner's default, so projects
 * without their own choice now run on Codenaya's account; a repeat says false.
 */
export const beginRemoval = mutation({
  args: connectionArgs,
  returns: v.object({ wasDefault: v.boolean() }),
  handler: async (ctx, { internalKey, connectionId, userId }) => {
    validateInternalKey(internalKey);
    const row = assertFound(await getOwnedConnectionOrNull(ctx, connectionId, userId));
    if (row.removingAt === undefined) {
      const now = Date.now();
      await markRemoving(ctx, row, now);
    }
    return { wasDefault: row.isDefault };
  },
});

/**
 * The next connections to clean up, any user's, longest waiting first since its last try
 * or, before that, its removal: those whose sandboxes can't be stopped must not hold up the others.
 */
export const claimRemovals = mutation({
  args: { internalKey: v.string() },
  returns: v.array(sealedRow),
  handler: async (ctx, { internalKey }) => {
    validateInternalKey(internalKey);
    const rows = await ctx.db
      .query("sandboxConnections")
      .withIndex("by_sweptAt", (q) => q.gte("sweptAt", 0))
      .take(REMOVAL_BATCH);
    for (const row of rows) await ctx.db.patch("sandboxConnections", row._id, { sweptAt: Date.now() });
    return rows;
  },
});

/** Deletes a connection being removed, with its key. Projects pinned to it then resolve to "unavailable". */
export const finishRemoval = mutation({
  args: connectionArgs,
  returns: v.null(),
  handler: async (ctx, { internalKey, connectionId, userId }) => {
    validateInternalKey(internalKey);
    const row = assertFound(await getOwnedConnectionOrNull(ctx, connectionId, userId));
    if (row.removingAt === undefined) throw appError("CONFLICT", "Removal has not started");
    await ctx.db.delete("sandboxConnections", row._id);
    return null;
  },
});
