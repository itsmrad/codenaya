import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { verifyAuth } from "./auth";
import {
  CASCADE_BATCH_SIZE,
  deleteProjectBatch,
  deleteRows,
  deleteShowcaseBatch,
  hideShowcaseEntries,
  releaseStorageIfUnreferenced,
} from "./projectCascade";
import { recordSignedUp } from "./activationEvents";
import { expireAgentMachine } from "./agentMachines";
import { profileOf } from "./creatorProfiles";
import { markBillingDeleted } from "./billingDeletion";
import { stopOwnerBotRuns, stopProjectBotRuns } from "./botRuns";
import { stopProjectReplies } from "./runEndings";
import { bumpEnvGeneration } from "./runtimeHandles";
import { normalizeWaitlistEmail } from "./waitlist";
import { markConnectionsRemoving } from "./sandboxConnections";
import { forgetUnread } from "./showcaseEntry";

/**
 * Users mirrored from Clerk.
 *
 * Clerk is the source of truth; the webhook in `convex/http.ts` feeds
 * `upsertFromClerk` and `markDeleted`. `ensureCurrent` covers the gap when a
 * user signs in before their `user.created` event has been delivered.
 */

const profileFields = {
  email: v.optional(v.string()),
  emailVerified: v.optional(v.boolean()),
  name: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
};

const getByClerkUserId = (ctx: QueryCtx, clerkUserId: string) =>
  ctx.db
    .query("users")
    .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", clerkUserId))
    .unique();

/** The signed-in user's profile, or null before the first sync. */
export const current = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    const user = await getByClerkUserId(ctx, identity.subject);
    return user && !user.deletedAt ? user : null;
  },
});

/** Creates the signed-in user's row from JWT claims if the webhook has not yet. */
export const ensureCurrent = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);

    const existing = await getByClerkUserId(ctx, identity.subject);
    if (existing) return existing._id;

    // The webhook sets `emailVerified`.
    return await ctx.db.insert("users", {
      clerkUserId: identity.subject,
      email: identity.email,
      name: identity.name,
      imageUrl: identity.pictureUrl,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Applies a `user.created` / `user.updated` event. Idempotent: replaying an
 * event rewrites the same row. Events older than the stored profile (Svix does
 * not guarantee order) and events for deleted users are ignored.
 */
export const upsertFromClerk = internalMutation({
  args: {
    clerkUserId: v.string(),
    ...profileFields,
    // Clerk's `updated_at` for this version of the user.
    updatedAt: v.number(),
    // Clerk's `created_at`: when the user signed up.
    createdAt: v.optional(v.number()),
  },
  handler: async (ctx, { clerkUserId, createdAt, ...profile }) => {
    const existing = await getByClerkUserId(ctx, clerkUserId);

    // ensureCurrent can store a newer profile before the sign-up webhook arrives.
    if (createdAt !== undefined && !existing?.deletedAt) {
      await recordSignedUp(ctx, clerkUserId, createdAt);
    }

    if (!existing) {
      await ctx.db.insert("users", { clerkUserId, ...profile });
    } else if (!existing.deletedAt && existing.updatedAt <= profile.updatedAt) {
      // Replace, not patch, so a field cleared in Clerk is cleared here too.
      await ctx.db.replace("users", existing._id, { clerkUserId, ...profile });
    } else {
      // A row from ensureCurrent is newer than the sign-up event that follows
      // it, but the event still knows the status of the same address.
      if (
        !existing.deletedAt &&
        existing.emailVerified === undefined &&
        profile.emailVerified &&
        profile.email === existing.email
      ) {
        await ctx.db.patch("users", existing._id, { emailVerified: true });
      }
      return;
    }

    await syncShowcaseOwner(ctx, clerkUserId, profile);
  },
});

/**
 * Showcase entries copy the owner's name and avatar at publish time; keep them
 * current. Bounded: a user with more entries than one batch keeps stale copies
 * on the rest until their next profile change.
 */
async function syncShowcaseOwner(
  ctx: MutationCtx,
  clerkUserId: string,
  profile: Pick<Doc<"users">, "name" | "imageUrl">,
) {
  const entries = await ctx.db
    .query("showcaseProjects")
    .withIndex("by_owner", (q) => q.eq("ownerId", clerkUserId))
    .take(CASCADE_BATCH_SIZE);

  for (const entry of entries) {
    await ctx.db.patch("showcaseProjects", entry._id, {
      ownerName: profile.name ?? entry.ownerName,
      ownerAvatarUrl: profile.imageUrl,
    });
  }
}

/**
 * Applies a `user.deleted` event: tombstones the row (dropping profile data)
 * and starts the purge. Also handles users who never had a row, e.g. accounts
 * created before the webhook existed.
 */
export const markDeleted = internalMutation({
  args: { clerkUserId: v.string() },
  handler: async (ctx, { clerkUserId }) => {
    const now = Date.now();
    const existing = await getByClerkUserId(ctx, clerkUserId);

    if (existing) {
      // Here, not in the purge: the tombstone keeps no email. The row goes
      // whichever account it names, since the address belongs to this user.
      const { email, emailVerified } = existing;
      if (email && emailVerified) {
        const waitlist = await ctx.db
          .query("proWaitlist")
          .withIndex("by_email", (q) => q.eq("email", normalizeWaitlistEmail(email)))
          .take(CASCADE_BATCH_SIZE);
        await deleteRows(ctx, "proWaitlist", waitlist);
      }
      await ctx.db.replace("users", existing._id, {
        clerkUserId,
        deletedAt: existing.deletedAt ?? now,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("users", {
        clerkUserId,
        deletedAt: now,
        updatedAt: now,
      });
    }

    const profile = await profileOf(ctx, clerkUserId);
    if (profile) await ctx.db.delete("creatorProfiles", profile._id);

    await markBillingDeleted(ctx, clerkUserId, now);
    await stopOwnerBotRuns(ctx, clerkUserId);
    await markConnectionsRemoving(ctx, clerkUserId, now);

    // Hide the first page of projects (and their share links) in this same
    // transaction; a larger account continues from a cursor in the purge.
    const cursor = await hideProjects(ctx, clerkUserId, null);
    await ctx.scheduler.runAfter(0, internal.users.purgeUserData, {
      clerkUserId,
      ...(cursor ? { cursor } : {}),
    });
  },
});

/**
 * Marks one page of a user's projects as being deleted (`deletingAt`) and
 * unpublishes their showcase entries (status "removed", like
 * `showcase.unpublish`), so share links and the public feed stop showing them
 * before the batched purge reaches them. Idempotent. Returns the cursor of the next page, or null when done.
 */
async function hideProjects(
  ctx: MutationCtx,
  userId: string,
  cursor: string | null,
): Promise<string | null> {
  const page = await ctx.db
    .query("projects")
    .withIndex("by_owner", (q) => q.eq("ownerId", userId))
    .paginate({ numItems: CASCADE_BATCH_SIZE, cursor });
  const now = Date.now();
  for (const project of page.page) {
    if (project.deletingAt === undefined) {
      await ctx.db.patch("projects", project._id, { deletingAt: now });
      await bumpEnvGeneration(ctx, project._id);
      await expireAgentMachine(ctx, project._id);
      // `markDeleted` stopped the owner's runs, but one may have started here since.
      await stopProjectBotRuns(ctx, project._id);
      await stopProjectReplies(ctx, project._id);
    }
    await hideShowcaseEntries(ctx, project._id);
  }
  return page.isDone ? null : page.continueCursor;
}

/**
 * Deletes everything a user owns, one bounded batch per run, rescheduling
 * itself until nothing is left. Tables that store user-owned data must be
 * added here (project-scoped tables belong in `projectCascade.ts`). Not here on
 * purpose: `sandboxConnections`, whose rows `markDeleted` marks for removal and
 * which must outlive this purge until their sandboxes are stopped. `agentMachines`
 * neither: `hideProjects` makes them due, and the sweep deletes each with its sandbox.
 */
export const purgeUserData = internalMutation({
  // `cursor` is set while the projects are still being hidden (see `hideProjects`).
  args: { clerkUserId: v.string(), cursor: v.optional(v.string()) },
  handler: async (ctx, { clerkUserId, cursor }) => {
    if (cursor !== undefined) {
      const next = await hideProjects(ctx, clerkUserId, cursor);
      await ctx.scheduler.runAfter(0, internal.users.purgeUserData, {
        clerkUserId,
        ...(next ? { cursor: next } : {}),
      });
      return;
    }
    const finished = await purgeUserDataBatch(ctx, clerkUserId);
    if (!finished) {
      const project = await ctx.db.query("projects").withIndex("by_owner", q => q.eq("ownerId", clerkUserId)).first();
      const delay = Math.max(0, (project?.publicPreview?.until ?? 0) - Date.now());
      await ctx.scheduler.runAfter(delay, internal.users.purgeUserData, {
        clerkUserId,
      });
    }
  },
});

async function purgeUserDataBatch(
  ctx: MutationCtx,
  userId: string,
): Promise<boolean> {
  const project = await ctx.db
    .query("projects")
    .withIndex("by_owner", (q) => q.eq("ownerId", userId))
    .first();
  if (project) {
    await deleteProjectBatch(ctx, project._id);
    return false;
  }

  // Normally removed with their project; this catches any left behind.
  const showcase = await ctx.db
    .query("showcaseProjects")
    .withIndex("by_owner", (q) => q.eq("ownerId", userId))
    .first();
  if (showcase) {
    await deleteShowcaseBatch(ctx, showcase);
    return false;
  }

  // Votes on other people's entries: take the vote back out of their score.
  const votes = await ctx.db
    .query("showcaseVotes")
    .withIndex("by_userId_and_showcaseProjectId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  for (const vote of votes) {
    const entry = await ctx.db.get("showcaseProjects", vote.showcaseProjectId);
    if (entry) {
      const field = vote.vote === "up" ? "upvotes" : "downvotes";
      await ctx.db.patch("showcaseProjects", entry._id, {
        [field]: Math.max(0, entry[field] - 1),
      });
    }
  }
  if (await deleteRows(ctx, "showcaseVotes", votes)) return false;

  const events = await ctx.db
    .query("showcaseEvents")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseEvents", events)) return false;

  const comments = await ctx.db
    .query("showcaseComments")
    .withIndex("by_authorId", (q) => q.eq("authorId", userId))
    .take(CASCADE_BATCH_SIZE);
  for (const comment of comments) await forgetUnread(ctx, comment);
  if (await deleteRows(ctx, "showcaseComments", comments)) return false;

  const views = await ctx.db
    .query("showcaseViews")
    .withIndex("by_userId_and_showcaseProjectId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseViews", views)) return false;

  const imports = await ctx.db
    .query("showcaseImports")
    .withIndex("by_userId_and_showcaseProjectId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "showcaseImports", imports)) return false;

  const connection = await ctx.db
    .query("userConnections")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (connection) {
    const links = await ctx.db
      .query("projectConnections")
      .withIndex("by_userConnection", (q) =>
        q.eq("userConnectionId", connection._id),
      )
      .take(CASCADE_BATCH_SIZE);
    if (!(await deleteRows(ctx, "projectConnections", links))) {
      await ctx.db.delete("userConnections", connection._id);
    }
    return false;
  }

  // Library skills; project skills and their settings went with the projects.
  const skills = await ctx.db
    .query("skills")
    .withIndex("by_owner_and_projectId", (q) => q.eq("ownerId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "skills", skills)) return false;

  const flowStates = await ctx.db
    .query("oauthFlowStates")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "oauthFlowStates", flowStates)) return false;

  const aiPreferences = await ctx.db
    .query("userAiPreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "userAiPreferences", aiPreferences)) return false;

  const workspacePreferences = await ctx.db
    .query("userWorkspacePreferences")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "userWorkspacePreferences", workspacePreferences)) return false;

  const pushSubscriptions = await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "pushSubscriptions", pushSubscriptions)) return false;

  const aiProviderKeys = await ctx.db
    .query("aiProviderKeys")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "aiProviderKeys", aiProviderKeys)) return false;

  const hostingConnections = await ctx.db
    .query("hostingConnections")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "hostingConnections", hostingConnections)) return false;

  const ledger = await ctx.db
    .query("creditLedger")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "creditLedger", ledger)) return false;

  const creditAccounts = await ctx.db
    .query("creditAccounts")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "creditAccounts", creditAccounts)) return false;

  // The site-wide rows (`userId: null`) stay: they're everyone's spend.
  const modelSpend = await ctx.db
    .query("modelSpend")
    .withIndex("by_userId_modelId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "modelSpend", modelSpend)) return false;

  const activationEvents = await ctx.db
    .query("activationEvents")
    .withIndex("by_userId_and_name_and_at", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "activationEvents", activationEvents)) return false;

  const chatAppLinks = await ctx.db
    .query("chatAppLinks")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "chatAppLinks", chatAppLinks)) return false;

  const chatAppRequests = await ctx.db
    .query("chatAppRequests")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "chatAppRequests", chatAppRequests)) return false;

  // Matched by user ID.
  const waitlist = await ctx.db
    .query("proWaitlist")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "proWaitlist", waitlist)) return false;

  const promoClaims = await ctx.db
    .query("promoClaims")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  if (await deleteRows(ctx, "promoClaims", promoClaims)) return false;

  const feedbackReports = await ctx.db
    .query("feedbackReports")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(CASCADE_BATCH_SIZE);
  for (const report of feedbackReports) {
    await ctx.db.delete("feedbackReports", report._id);
    if (report.pictureId) await releaseStorageIfUnreferenced(ctx, report.pictureId);
  }
  if (feedbackReports.length > 0) return false;

  return true;
}
