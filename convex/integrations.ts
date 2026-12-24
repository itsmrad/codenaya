import { v } from "convex/values";

import { Doc, Id } from "./_generated/dataModel";
import { MutationCtx, QueryCtx, mutation, query } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { getOwnedProject } from "./projects";
import { connectionName, getProvider } from "../src/features/integrations/catalog";

/**
 * User-facing integration functions, called from React through the
 * authenticated Convex client.
 *
 * ## What is deliberately absent
 *
 * Nothing here writes or returns credential material. Sealing requires
 * `node:crypto` and the KEK, neither of which belongs in the Convex runtime, so
 * every secret write happens in a Next.js route handler and lands via the
 * `internalKey`-gated mutations in `system.ts`.
 *
 * Reads here return *summaries* built by an explicit field allowlist. That is
 * the important detail: a denylist would silently start leaking the moment a new
 * sealed field is added to the schema, whereas an allowlist fails closed.
 */

/** Most connections read for one user, and links for one project (#212). */
export const MAX_USER_CONNECTIONS = 100;
export const MAX_PROJECT_CONNECTIONS = 100;

/** Pending approvals listed at once; a run waits on one at a time. */
const MAX_PENDING_APPROVALS = 50;

/** Connection fields that are safe to send to the browser. */
export interface UserConnectionSummary {
  _id: Id<"userConnections">;
  providerId: string;
  label: string;
  authMode: "oauth" | "api_key" | "none";
  serverUrl: string;
  status: "active" | "needs_reauth" | "revoked" | "error";
  statusMessage?: string;
  maskedPreview: string;
  scopes: string[];
  tokenExpiresAt?: number;
  lastUsedAt?: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * Project a stored connection down to browser-safe fields.
 *
 * Written as an explicit allowlist rather than `{ ...doc, ciphertext: undefined }`
 * so that adding a sealed field to the schema cannot accidentally widen what the
 * client receives.
 */
function toConnectionSummary(doc: Doc<"userConnections">): UserConnectionSummary {
  return {
    _id: doc._id,
    providerId: doc.providerId,
    label: doc.label,
    authMode: doc.authMode,
    serverUrl: doc.serverUrl,
    status: doc.status,
    statusMessage: doc.statusMessage,
    maskedPreview: doc.maskedPreview,
    scopes: doc.scopes,
    tokenExpiresAt: doc.tokenExpiresAt,
    lastUsedAt: doc.lastUsedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function assertConnectionOwner(
  ctx: QueryCtx | MutationCtx,
  connectionId: Id<"userConnections">,
  userId: string,
): Promise<Doc<"userConnections">> {
  const connection = await ctx.db.get("userConnections", connectionId);

  if (!connection) {
    throw appError("NOT_FOUND", "Connection not found");
  }

  if (connection.userId !== userId) {
    throw appError("FORBIDDEN", "Unauthorized to access this connection");
  }

  return connection;
}

// ─────────────────────────────────────────────────────────────────────────────
// Queries
// ─────────────────────────────────────────────────────────────────────────────

/** Every connection the signed-in user holds, newest first. */
export const listUserConnections = query({
  args: {},
  handler: async (ctx): Promise<UserConnectionSummary[]> => {
    const identity = await verifyAuth(ctx);

    const connections = await ctx.db
      .query("userConnections")
      .withIndex("by_user", (q) => q.eq("userId", identity.subject))
      .order("desc")
      .take(MAX_USER_CONNECTIONS);

    return connections
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(toConnectionSummary);
  },
});

/**
 * Connections attached to one project, each with the scope that project uses.
 *
 * Returns the link row plus a summary of the underlying credential so the UI can
 * render a project's integrations in a single round trip.
 */
export const listProjectConnections = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const links = await ctx.db
      .query("projectConnections")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(MAX_PROJECT_CONNECTIONS);

    const results = [];
    for (const link of links) {
      const connection = await ctx.db.get(
        "userConnections",
        link.userConnectionId,
      );

      // A link whose credential was deleted is stale rather than fatal; skip it
      // so a partially-cascaded delete cannot break the whole panel.
      if (!connection) continue;

      results.push({
        _id: link._id,
        projectId: link.projectId,
        userConnectionId: link.userConnectionId,
        enabled: link.enabled,
        readOnly: link.readOnly,
        providerScope: link.providerScope,
        allowedTools: link.allowedTools,
        writeApproved: link.writeApproved,
        toolCount: link.toolBaseline?.length,
        toolBaselineAt: link.toolBaselineAt,
        connection: toConnectionSummary(connection),
      });
    }

    return results.sort((a, b) =>
      a.connection.providerId.localeCompare(b.connection.providerId),
    );
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Mutations
//
// Only non-secret operations live here. Anything that needs to seal or unseal a
// credential goes through system.ts.
// ─────────────────────────────────────────────────────────────────────────────

const providerScopeValidator = v.object({
  projectRef: v.optional(v.string()),
  categories: v.optional(v.array(v.string())),
  features: v.optional(v.array(v.string())),
  toolsets: v.optional(v.array(v.string())),
  orgSlug: v.optional(v.string()),
  projectSlug: v.optional(v.string()),
});

export const listConnectionProjects = query({
  args: { connectionId: v.id("userConnections") },
  returns: v.array(
    v.object({
      projectId: v.id("projects"),
      name: v.string(),
      readOnly: v.boolean(),
      enabled: v.boolean(),
      providerScope: providerScopeValidator,
      allowedTools: v.optional(v.array(v.string())),
    }),
  ),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await assertConnectionOwner(ctx, args.connectionId, identity.subject);
    const links = await ctx.db
      .query("projectConnections")
      .withIndex("by_userConnection", (q) =>
        q.eq("userConnectionId", args.connectionId),
      )
      .take(MAX_PROJECT_CONNECTIONS);
    const projects = [];
    for (const link of links) {
      const project = await ctx.db.get("projects", link.projectId);
      if (
        !project ||
        project.deletingAt ||
        project.ownerId !== identity.subject ||
        link.ownerId !== identity.subject
      )
        continue;
      projects.push({
        projectId: project._id,
        name: project.name,
        readOnly: link.readOnly,
        enabled: link.enabled,
        providerScope: link.providerScope,
        allowedTools: link.allowedTools,
      });
    }
    return projects;
  },
});

/** Attach one of the user's connections to one of their projects. */
export const linkConnectionToProject = mutation({
  args: {
    projectId: v.id("projects"),
    userConnectionId: v.id("userConnections"),
    readOnly: v.optional(v.boolean()),
    providerScope: v.optional(providerScopeValidator),
    allowedTools: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    // Both sides must belong to the caller. Checking only the project would let
    // a user borrow someone else's credential into their own project.
    await getOwnedProject(ctx, args.projectId, identity.subject);
    await assertConnectionOwner(ctx, args.userConnectionId, identity.subject);

    const existing = await ctx.db
      .query("projectConnections")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .take(MAX_PROJECT_CONNECTIONS);
    // At the cap the duplicate check below can't see every link, so stop here.
    if (existing.length === MAX_PROJECT_CONNECTIONS) {
      throw appError(
        "LIMIT_EXCEEDED",
        `A project can have at most ${MAX_PROJECT_CONNECTIONS} connections`,
      );
    }

    const duplicate = existing.find(
      (link) => link.userConnectionId === args.userConnectionId,
    );
    if (duplicate) {
      throw appError(
        "CONFLICT",
        "This connection is already linked to the project",
      );
    }

    const now = Date.now();

    return await ctx.db.insert("projectConnections", {
      projectId: args.projectId,
      userConnectionId: args.userConnectionId,
      ownerId: identity.subject,
      enabled: true,
      // Read-only unless the user opts out. A new integration should not be able
      // to mutate infrastructure until that is an explicit choice.
      readOnly: args.readOnly ?? true,
      providerScope: args.providerScope ?? {},
      allowedTools: args.allowedTools,
      writeApproved: false,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/**
 * Change a project connection's scope or state.
 *
 * Any change to scope or the read-only flag clears the tool baseline: the set of
 * tools the server exposes depends on that scope, so a stale baseline would
 * either raise false drift alarms or, worse, silently accept tools that were
 * never reviewed.
 */
export const updateProjectConnection = mutation({
  args: {
    id: v.id("projectConnections"),
    enabled: v.optional(v.boolean()),
    readOnly: v.optional(v.boolean()),
    providerScope: v.optional(providerScopeValidator),
    allowedTools: v.optional(v.array(v.string())),
    writeApproved: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const link = await ctx.db.get("projectConnections", args.id);
    if (!link) {
      throw appError("NOT_FOUND", "Project connection not found");
    }
    if (link.ownerId !== identity.subject) {
      throw appError(
        "FORBIDDEN",
        "Unauthorized to update this project connection",
      );
    }

    const scopeChanged =
      args.providerScope !== undefined ||
      (args.readOnly !== undefined && args.readOnly !== link.readOnly) ||
      args.allowedTools !== undefined;

    await ctx.db.patch("projectConnections", args.id, {
      ...(args.enabled !== undefined ? { enabled: args.enabled } : {}),
      ...(args.readOnly !== undefined ? { readOnly: args.readOnly } : {}),
      ...(args.providerScope !== undefined
        ? { providerScope: args.providerScope }
        : {}),
      ...(args.allowedTools !== undefined
        ? { allowedTools: args.allowedTools }
        : {}),
      ...(args.writeApproved !== undefined
        ? { writeApproved: args.writeApproved }
        : {}),
      ...(scopeChanged
        ? { toolBaseline: undefined, toolBaselineAt: undefined }
        : {}),
      updatedAt: Date.now(),
    });
  },
});

export const unlinkProjectConnection = mutation({
  args: { id: v.id("projectConnections") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const link = await ctx.db.get("projectConnections", args.id);
    if (!link) {
      throw appError("NOT_FOUND", "Project connection not found");
    }
    if (link.ownerId !== identity.subject) {
      throw appError(
        "FORBIDDEN",
        "Unauthorized to unlink this project connection",
      );
    }

    await ctx.db.delete("projectConnections", args.id);
  },
});

/**
 * Delete a credential and every project link that depends on it.
 *
 * Links are removed first so no window exists in which a link points at a
 * missing credential.
 */
export const deleteUserConnection = mutation({
  args: { id: v.id("userConnections") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await assertConnectionOwner(ctx, args.id, identity.subject);

    const links = await ctx.db
      .query("projectConnections")
      .withIndex("by_userConnection", (q) => q.eq("userConnectionId", args.id))
      // A link left past this cap is pruned by
      // `maintenance.pruneOrphanedProjectConnections`.
      .take(MAX_PROJECT_CONNECTIONS);

    for (const link of links) {
      await ctx.db.delete("projectConnections", link._id);
    }

    // Env vars written by this integration are intentionally left in place:
    // deleting a credential should not silently break a running app. They are
    // marked with `sourceConnectionId` so the UI can offer removal separately.
    await ctx.db.delete("userConnections", args.id);

    return { unlinkedProjects: links.length };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Approvals (human-in-the-loop gate for destructive tools)
// ─────────────────────────────────────────────────────────────────────────────

/** The account an approval's call goes to, or just the service once the connection is gone. */
async function approvalProviderName(ctx: QueryCtx, { projectConnectionId, ownerId, providerId }: Doc<"mcpApprovals">) {
  const link = await ctx.db.get("projectConnections", projectConnectionId);
  const connection = link && (await ctx.db.get("userConnections", link.userConnectionId));
  const provider = getProvider(providerId);
  return connection?.userId === ownerId ? connectionName(provider, connection.label) : (provider?.displayName ?? providerId);
}

/** Pending approval requests for a project, oldest first. */
export const listPendingApprovals = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    // No wall clock here: a query isn't rerun as time passes (#53). The prompt
    // withdraws its buttons at `expiresAt` on the client's clock, and
    // `maintenance.pruneMcpApprovals` marks the row expired soon after.
    const pending = await ctx.db
      .query("mcpApprovals")
      .withIndex("by_project_and_status", (q) =>
        q.eq("projectId", args.projectId).eq("status", "pending"),
      )
      .take(MAX_PENDING_APPROVALS);

    // Named here, so that no page loads the whole catalog to show a name.
    return await Promise.all(
      pending
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(async (row) => ({ ...row, providerName: await approvalProviderName(ctx, row) })),
    );
  },
});

/**
 * Every question waiting for the caller, oldest first. No wall clock, like
 * `listPendingApprovals`: the client withdraws a lapsed one.
 */
export const listOwnPendingApprovals = query({
  args: {},
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    const pending = await ctx.db
      .query("mcpApprovals")
      .withIndex("by_owner_and_status", (q) =>
        q.eq("ownerId", identity.subject).eq("status", "pending"),
      )
      .take(MAX_PENDING_APPROVALS);

    const listed = await Promise.all(
      pending.map(async (row) => {
        const project = await ctx.db.get("projects", row.projectId);
        if (!project || project.deletingAt !== undefined || project.ownerId !== identity.subject) {
          return null;
        }
        return {
          _id: row._id,
          projectId: row.projectId,
          projectName: project.name,
          providerId: row.providerId,
          providerName: await approvalProviderName(ctx, row),
          toolName: row.toolName,
          argsPreview: row.argsPreview,
          expiresAt: row.expiresAt,
        };
      }),
    );
    return listed.filter((row) => row !== null);
  },
});

/**
 * Approve or deny a pending tool call. Returns "expired" when the deadline had
 * passed or the run has ended, instead of throwing: a throw would roll back the
 * expiry write (#212).
 */
export const resolveApproval = mutation({
  args: {
    id: v.id("mcpApprovals"),
    decision: v.union(v.literal("approved"), v.literal("denied")),
  },
  returns: v.union(v.literal("expired"), v.null()),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const approval = await ctx.db.get("mcpApprovals", args.id);
    if (!approval) {
      throw appError("NOT_FOUND", "Approval request not found");
    }
    if (approval.ownerId !== identity.subject) {
      throw appError("FORBIDDEN", "Unauthorized to resolve this approval");
    }
    if (approval.status === "expired") return "expired";
    if (approval.status !== "pending") {
      throw appError(
        "CONFLICT",
        `This request was already ${approval.status}`,
        { status: approval.status },
      );
    }
    const runEnded =
      approval.messageId !== undefined &&
      (await ctx.db.get("messages", approval.messageId))?.status !== "processing";
    if (runEnded || approval.expiresAt <= Date.now()) {
      // Record the expiry so the row reflects reality, then refuse. Approving
      // after the agent stopped waiting would leave the user believing an action
      // ran when it did not.
      await ctx.db.patch("mcpApprovals", args.id, {
        status: "expired",
        resolvedAt: Date.now(),
      });
      return "expired";
    }

    await ctx.db.patch("mcpApprovals", args.id, {
      status: args.decision,
      resolvedAt: Date.now(),
    });
    return null;
  },
});
