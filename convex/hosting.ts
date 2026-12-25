import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import schema, { hostedSiteStateValidator, sealedKeyFields } from "./schema";

/**
 * Publishing a project to its owner's own hosting account. The token is tested,
 * sealed and opened by the Next.js server only. `get` and `disconnect` are for the
 * browser, the rest take the internal key and the user they act for.
 */

/** A try that is still "sending" after this died with its server: the route may run 300 s. */
export const SENDING_LIMIT_MS = 6 * 60_000;

/** `errorCode` reaches the browser, so the host's own text (which may quote a token) is refused. */
const ERROR_CODE = /^[a-z_]{1,40}$/;

const connectionFields = schema.tables.hostingConnections.validator;
const siteFields = schema.tables.hostedSites.validator;

const getConnection = (ctx: QueryCtx, userId: string) =>
  ctx.db.query("hostingConnections").withIndex("by_userId", (q) => q.eq("userId", userId)).unique();

const getSite = (ctx: QueryCtx, projectId: Id<"projects">) =>
  ctx.db.query("hostedSites").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).unique();

// ─── Browser ───

/** What the publish window shows. An allowlist, so a new field can't leak by default. */
export const get = query({
  args: { projectId: v.id("projects") },
  returns: v.object({
    account: v.union(v.null(), connectionFields.pick("accountName", "maskedPreview")),
    site: v.union(
      v.null(),
      siteFields.pick("hostProjectName", "state", "startedAt", "errorCode", "logUrl", "live", "sendsSecrets").extend({
        // False after connecting another account: the next publish makes a new site there.
        inThisAccount: v.boolean(),
      }),
    ),
  }),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    const [connection, site] = await Promise.all([getConnection(ctx, identity.subject), getSite(ctx, projectId)]);
    return {
      account: connection && { accountName: connection.accountName, maskedPreview: connection.maskedPreview },
      site: site && {
        hostProjectName: site.hostProjectName,
        state: site.state,
        startedAt: site.startedAt,
        errorCode: site.errorCode,
        logUrl: site.logUrl,
        live: site.live,
        sendsSecrets: site.sendsSecrets,
        inThisAccount: site.hostProjectId !== undefined && site.accountId === connection?.accountId,
      },
    };
  },
});

/** Projects looked at for a live site. */
const MAX_PROJECTS_CHECKED = 50;

/** Whether one of the caller's newest projects is live in their own hosting account. */
export const hasLiveSite = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const { subject } = await verifyAuth(ctx);
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerId", subject))
      .order("desc")
      .take(MAX_PROJECTS_CHECKED);
    const sites = await Promise.all(projects.map(({ _id }) => getSite(ctx, _id)));
    return sites.some((site) => site?.live !== undefined);
  },
});

/** Forgets the token. Published sites stay online in the user's own account. */
export const disconnect = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    const connection = await getConnection(ctx, identity.subject);
    if (connection) await ctx.db.delete("hostingConnections", connection._id);
    return null;
  },
});

// ─── Our server (internal key) ───

const serverArgs = { internalKey: v.string(), userId: v.string() };
const attemptArgs = { ...serverArgs, projectId: v.id("projects"), attemptId: v.string() };

/** Stores a token that was just tested, in place of the one before. */
export const connect = mutation({
  args: { ...serverArgs, ...connectionFields.pick("accountId", "accountName", "teamId").fields, ...sealedKeyFields },
  returns: v.null(),
  handler: async (ctx, { internalKey, ...connection }) => {
    validateInternalKey(internalKey);
    // The account may have been deleted during the test; nothing would remove this row then.
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", connection.userId))
      .unique();
    if (user?.deletedAt !== undefined) throw appError("NOT_FOUND", "User not found");

    const old = await getConnection(ctx, connection.userId);
    if (old) await ctx.db.delete("hostingConnections", old._id);
    await ctx.db.insert("hostingConnections", { ...connection, createdAt: Date.now() });
    return null;
  },
});

/** The sealed account and the project's site, for our server to talk to the host. */
export const getForServer = query({
  args: { ...serverArgs, projectId: v.id("projects") },
  returns: v.object({
    connection: v.union(v.null(), connectionFields.extend({ _id: v.id("hostingConnections"), _creationTime: v.number() })),
    site: v.union(v.null(), siteFields.extend({ _id: v.id("hostedSites"), _creationTime: v.number() })),
  }),
  handler: async (ctx, { internalKey, userId, projectId }) => {
    validateInternalKey(internalKey);
    await getOwnedProject(ctx, projectId, userId);
    return { connection: await getConnection(ctx, userId), site: await getSite(ctx, projectId) };
  },
});

/** Starts a publish, unless one is being sent already. What visitors see stays as it is until the new one is ready. */
export const begin = mutation({
  args: { ...attemptArgs, ...siteFields.pick("accountId", "sendsSecrets", "acceptedFindings").fields },
  returns: v.object({ hostProjectId: v.optional(v.string()) }),
  handler: async (ctx, { internalKey, userId, projectId, ...next }) => {
    validateInternalKey(internalKey);
    await getOwnedProject(ctx, projectId, userId);
    const site = await getSite(ctx, projectId);
    const now = Date.now();
    if (site?.state === "sending" && now - site.startedAt < SENDING_LIMIT_MS) {
      throw appError("CONFLICT", "This project is being published already");
    }
    const row = { projectId, ...next, state: "sending" as const, startedAt: now };
    if (site && site.accountId === next.accountId) {
      const { hostProjectId, hostProjectName, live } = site;
      await ctx.db.replace("hostedSites", site._id, { ...row, hostProjectId, hostProjectName, live });
      return { hostProjectId };
    }
    // Another account: its site is a new one. The earlier one stays online over there.
    if (site) await ctx.db.delete("hostedSites", site._id);
    await ctx.db.insert("hostedSites", row);
    return {};
  },
});

/** Records how the publish `attemptId` goes on. News about an earlier one is dropped. */
export const advance = mutation({
  args: {
    ...attemptArgs,
    change: siteFields.pick("hostProjectId", "hostProjectName", "deploymentId", "logUrl", "errorCode").partial().extend({
      state: v.optional(hostedSiteStateValidator),
      /** With "ready": what visitors see now. */
      address: v.optional(v.string()),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, userId, projectId, attemptId, change: { address, ...change } }) => {
    validateInternalKey(internalKey);
    if (change.errorCode && !ERROR_CODE.test(change.errorCode)) throw appError("INVALID_ARGUMENT", "Invalid error code");
    await getOwnedProject(ctx, projectId, userId);
    const site = await getSite(ctx, projectId);
    if (!site || site.attemptId !== attemptId) return null;
    await ctx.db.patch("hostedSites", site._id, {
      ...change,
      ...(address ? { live: { address, at: Date.now() } } : {}),
    });
    return null;
  },
});

/** The project is gone at the host, so there is no site any more. */
export const forget = mutation({
  args: attemptArgs,
  returns: v.null(),
  handler: async (ctx, { internalKey, userId, projectId, attemptId }) => {
    validateInternalKey(internalKey);
    await getOwnedProject(ctx, projectId, userId);
    const site = await getSite(ctx, projectId);
    if (site?.attemptId === attemptId) await ctx.db.delete("hostedSites", site._id);
    return null;
  },
});
