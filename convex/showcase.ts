import { v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator, type PaginationResult } from "convex/server";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { NO_NAME, profileOf, profileWithHandle, publicAuthors } from "./creatorProfiles";
import { appError } from "./errors";
import { getOwnedProject } from "./projects";
import { remixProject } from "./projectCopy";
import { getUnclaimedStorage, releaseBlobs } from "./projectCascade";
import { recordProjectEvent } from "./activationEvents";
import schema from "./schema";
import { entryWithStatus, liveEntry, unreadCount } from "./showcaseEntry";
import { findingLocations, projectTextFiles, publicEnvVars } from "./secretScan";
import { isChatImageType } from "../src/features/conversations/chat-images";
import { normalizeHandle } from "../src/features/showcase/handle";
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_TAGS,
  MAX_TAG_LENGTH,
  MAX_TITLE_LENGTH,
} from "../src/features/showcase/limits";
import { scanProject } from "../src/features/security/scan-project";

// ─── Queries ───

type ShowcaseSort = "newest" | "upvotes" | "imports" | "picks";
type ShowcaseTags = { techStack?: string[]; designStyle?: string[] };

/** Published projects, highest `sortBy` value first, optionally in one category. "picks" is the featured ones, newest first. */
const publishedInOrder = (ctx: QueryCtx, sortBy: ShowcaseSort, category?: string) => {
  const table = ctx.db.query("showcaseProjects");
  if (category) {
    const index = {
      newest: "by_status_and_category_and_publishedAt",
      upvotes: "by_status_and_category_and_upvotes",
      imports: "by_status_and_category_and_importCount",
    } as const;
    if (sortBy === "picks") {
      return table
        .withIndex("by_status_and_category_and_featured_and_publishedAt", (q) =>
          q.eq("status", "published").eq("category", category).eq("featured", true)
        )
        .order("desc");
    }
    return table
      .withIndex(index[sortBy], (q) =>
        q.eq("status", "published").eq("category", category)
      )
      .order("desc");
  }
  const index = {
    newest: "by_status_and_publishedAt",
    upvotes: "by_status_and_upvotes",
    imports: "by_status_and_importCount",
  } as const;
  if (sortBy === "picks") {
    return table
      .withIndex("by_status_and_featured_and_publishedAt", (q) => q.eq("status", "published").eq("featured", true))
      .order("desc");
  }
  return table
    .withIndex(index[sortBy], (q) => q.eq("status", "published"))
    .order("desc");
};

/**
 * Tag filters have no index (they are arrays), so they apply to each fetched
 * page: a project matches when it has any selected tag of each group. Pages
 * can come back short, and the client loads more to fill in.
 */
const matchesTags = (item: Doc<"showcaseProjects">, tags: ShowcaseTags) =>
  (!tags.techStack?.length || tags.techStack.some((t) => item.techStack.includes(t))) &&
  (!tags.designStyle?.length || tags.designStyle.some((d) => item.designStyle.includes(d)));

/**
 * Published entries as anyone may see them, with their preview image URLs. The
 * project and owner ids stay private: API routes act on a project id, so a
 * public one would hand every visitor a target (#208). The preview's storage
 * id stays private too: it is a handle on the blob, the URL is all a viewer
 * needs (#211). `ownerHandle` is null unless the owner chose one.
 */
const toPublicEntries = async (
  ctx: QueryCtx,
  entries: Doc<"showcaseProjects">[],
  authorOf = publicAuthors(ctx)
) =>
  await Promise.all(
    entries.map(
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out on purpose
      async ({ projectId, ownerId, previewImageId, secretScanAcknowledged, filesChangedAt, unreadComments, ...entry }) => {
        const previewUrl = previewImageId
          ? await ctx.storage.getUrl(previewImageId)
          : null;
        const { name: ownerName, handle: ownerHandle } = await authorOf(ownerId, entry.ownerName);
        return { ...entry, ownerName, previewUrl, ownerHandle };
      }
    )
  );

/** A page of public showcase entries, tag-filtered. */
const toFeedPage = async (
  ctx: QueryCtx,
  results: PaginationResult<Doc<"showcaseProjects">>,
  tags: ShowcaseTags
) => {
  const page = await toPublicEntries(ctx, results.page.filter((item) => matchesTags(item, tags)));
  return { ...results, page };
};

const feedFilterArgs = {
  category: v.optional(v.string()),
  techStack: v.optional(v.array(v.string())),
  designStyle: v.optional(v.array(v.string())),
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const WEEKLY_EVENT_LIMIT = 500;
const WEEKLY_PAGE_MAX = 50;
const publicEntryValidator = schema.tables.showcaseProjects.validator
  .omit("projectId", "ownerId", "previewImageId", "secretScanAcknowledged", "filesChangedAt", "unreadComments")
  .extend({
    _id: v.id("showcaseProjects"),
    _creationTime: v.number(),
    previewUrl: v.union(v.string(), v.null()),
    ownerHandle: v.union(v.string(), v.null()),
  });

/** Shared bounded weekly scores; no counter writes or extra reads on the vote path. */
const weeklyRanking = async (ctx: QueryCtx, now: number) => {
  if (!Number.isFinite(now)) throw appError("INVALID_ARGUMENT", "Invalid ranking time");
  // shortcut: samples the newest 500 events; materialize scores when traffic exceeds this window.
  const events = await ctx.db.query("showcaseEvents")
    .withIndex("by_createdAt", (q) => q.gte("createdAt", now - WEEK_MS).lte("createdAt", now))
    .order("desc")
    .take(WEEKLY_EVENT_LIMIT);
  const seen = new Set<string>();
  const scores = new Map<Id<"showcaseProjects">, number>();
  for (const event of events) {
    const key = JSON.stringify([event.showcaseProjectId, event.userId, event.kind, Math.floor(event.createdAt / DAY_MS)]);
    if (seen.has(key)) continue;
    seen.add(key);
    scores.set(event.showcaseProjectId, (scores.get(event.showcaseProjectId) ?? 0) + (event.kind === "remix" ? 2 : 1));
  }
  const ranked = await Promise.all([...scores].map(async ([id, score]) => ({
    item: await ctx.db.get("showcaseProjects", id), score,
  })));
  return ranked
    .filter((row): row is { item: Doc<"showcaseProjects">; score: number } => row.item?.status === "published")
    .sort((a, b) => b.score - a.score || b.item.publishedAt - a.item.publishedAt || a.item._id.localeCompare(b.item._id));
};

export const getTopCreators = query({
  args: { now: v.number(), limit: v.optional(v.number()) },
  returns: v.array(v.object({
    name: v.string(), avatarUrl: v.union(v.string(), v.null()), score: v.number(), handle: v.union(v.string(), v.null()),
  })),
  handler: async (ctx, args) => {
    const ranked = await weeklyRanking(ctx, args.now);
    const creators = new Map<string, { name: string; avatarUrl: string | null; score: number }>();
    for (const { item, score } of ranked) {
      const creator = creators.get(item.ownerId);
      if (creator) creator.score += score;
      else creators.set(item.ownerId, { name: item.ownerName, avatarUrl: item.ownerAvatarUrl ?? null, score });
    }
    const limit = Number.isFinite(args.limit ?? 5) ? Math.min(5, Math.max(1, Math.floor(args.limit ?? 5))) : 5;
    const top = [...creators].sort(([, a], [, b]) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
    const authorOf = publicAuthors(ctx);
    return await Promise.all(top.map(async ([ownerId, creator]) => ({
      ...creator, ...(await authorOf(ownerId, creator.name)),
    })));
  },
});

/** Whether anything is featured, so the feed only offers "Staff picks" when it has some. */
export const hasStaffPicks = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => Boolean(await publishedInOrder(ctx, "picks").first()),
});

export const list = query({
  args: {
    paginationOpts: paginationOptsValidator,
    ...feedFilterArgs,
    now: v.optional(v.number()),
    sortBy: v.optional(
      v.union(v.literal("newest"), v.literal("upvotes"), v.literal("imports"), v.literal("week"), v.literal("picks"))
    ),
  },
  returns: paginationResultValidator(publicEntryValidator),
  handler: async (ctx, args) => {
    if (args.sortBy === "week") {
      if (args.now === undefined) throw appError("INVALID_ARGUMENT", "Weekly ranking needs a time");
      const ranked = (await weeklyRanking(ctx, args.now))
        .map(({ item }) => item)
        .filter((item) => (!args.category || item.category === args.category) && matchesTags(item, args));
      const offset = args.paginationOpts.cursor === null ? 0 : Number(args.paginationOpts.cursor);
      if (!Number.isInteger(offset) || offset < 0 || offset > WEEKLY_EVENT_LIMIT) {
        throw appError("INVALID_ARGUMENT", "Invalid weekly cursor");
      }
      const requested = args.paginationOpts.numItems;
      const size = Number.isFinite(requested) ? Math.min(WEEKLY_PAGE_MAX, Math.max(1, Math.floor(requested))) : WEEKLY_PAGE_MAX;
      const end = offset + size;
      return {
        page: await toPublicEntries(ctx, ranked.slice(offset, end)),
        isDone: end >= ranked.length,
        continueCursor: String(Math.min(end, ranked.length)),
      };
    }
    const results = await publishedInOrder(
      ctx,
      args.sortBy ?? "newest",
      args.category
    ).paginate(args.paginationOpts);
    return await toFeedPage(ctx, results, args);
  },
});

/** Title search, best match first. */
export const search = query({
  args: {
    paginationOpts: paginationOptsValidator,
    query: v.string(),
    ...feedFilterArgs,
  },
  handler: async (ctx, args) => {
    const results = await ctx.db
      .query("showcaseProjects")
      .withSearchIndex("search_title", (q) => {
        const published = q.search("title", args.query).eq("status", "published");
        return args.category ? published.eq("category", args.category) : published;
      })
      .paginate(args.paginationOpts);
    return await toFeedPage(ctx, results, args);
  },
});

export const getById = query({
  args: { id: v.id("showcaseProjects") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item || item.status !== "published") {
      return null;
    }

    return (await toPublicEntries(ctx, [item]))[0];
  },
});

/** Most entries on a profile page: the newest ones. */
const PROFILE_MAX = 60;

/**
 * A creator's public profile, or null for an unknown handle and for someone
 * with nothing published. The name and picture are those of their newest
 * entry, so the page never shows one that isn't public already.
 */
export const getProfile = query({
  args: { handle: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      handle: v.string(),
      name: v.string(),
      avatarUrl: v.union(v.string(), v.null()),
      entries: v.array(publicEntryValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const profile = await profileWithHandle(ctx, normalizeHandle(args.handle));
    if (!profile) return null;
    // shortcut: no paging; add it when somebody publishes more than PROFILE_MAX.
    const entries = await ctx.db
      .query("showcaseProjects")
      .withIndex("by_ownerId_and_status_and_publishedAt", (q) =>
        q.eq("ownerId", profile.userId).eq("status", "published"))
      .order("desc")
      .take(PROFILE_MAX);
    if (entries.length === 0) return null;
    const [{ ownerName, ownerAvatarUrl }] = entries;
    const authorOf = publicAuthors(ctx);
    return {
      handle: profile.handle,
      name: (await authorOf(profile.userId, ownerName)).name,
      avatarUrl: ownerAvatarUrl ?? null,
      entries: await toPublicEntries(ctx, entries, authorOf),
    };
  },
});

/** Entries listed in the sitemap: the newest ones. */
const SITEMAP_MAX = 500;

/** What /sitemap.xml links to: published entries, and the profiles of their owners. */
export const getSitemap = query({
  args: {},
  returns: v.object({
    entries: v.array(v.object({ id: v.id("showcaseProjects"), publishedAt: v.number() })),
    handles: v.array(v.string()),
  }),
  handler: async (ctx) => {
    const entries = await publishedInOrder(ctx, "newest").take(SITEMAP_MAX);
    const owners = [...new Set(entries.map(({ ownerId }) => ownerId))];
    const profiles = await Promise.all(owners.map((ownerId) => profileOf(ctx, ownerId)));
    return {
      entries: entries.map(({ _id, publishedAt }) => ({ id: _id, publishedAt })),
      handles: profiles.flatMap((profile) => (profile ? [profile.handle] : [])),
    };
  },
});

export const getUserVote = query({
  args: { showcaseProjectId: v.id("showcaseProjects") },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    const vote = await ctx.db
      .query("showcaseVotes")
      .withIndex("by_userId_and_showcaseProjectId", (q) =>
        q
          .eq("userId", identity.subject)
          .eq("showcaseProjectId", args.showcaseProjectId)
      )
      .unique();

    return vote?.vote ?? null;
  },
});

export const getMyPublished = query({
  args: {},
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);

    const entries = await ctx.db
      .query("showcaseProjects")
      .withIndex("by_owner", (q) => q.eq("ownerId", identity.subject))
      .order("desc")
      .take(50);
    return entries.filter((e) => e.status !== "removed");
  },
});

/**
 * The caller's project's live showcase entry id, or null. Owner-only, and
 * only the entry id: it is public anyway, unlike the owner id (#239).
 */
export const isProjectPublished = query({
  args: { projectId: v.id("projects") },
  returns: v.union(v.id("showcaseProjects"), v.null()),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    return (await liveEntry(ctx, args.projectId))?._id ?? null;
  },
});

/**
 * What the owner published of this project, to edit it, and whether the
 * project's files changed since, and how many comments they haven't seen; null
 * when it isn't published. Owner-only.
 */
export const getOwnEntry = query({
  args: { projectId: v.id("projects") },
  returns: v.union(
    v.null(),
    schema.tables.showcaseProjects.validator
      .pick("title", "description", "category", "techStack", "designStyle")
      .extend({
        _id: v.id("showcaseProjects"),
        previewUrl: v.union(v.string(), v.null()),
        changed: v.boolean(),
        unreadComments: v.number(),
      }),
  ),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const entry = await liveEntry(ctx, args.projectId);
    if (!entry) return null;
    const { _id, title, description, category, techStack, designStyle } = entry;
    return {
      _id, title, description, category, techStack, designStyle,
      previewUrl: entry.previewImageId ? await ctx.storage.getUrl(entry.previewImageId) : null,
      changed: entry.filesChangedAt !== undefined,
      unreadComments: unreadCount(entry) ?? 0,
    };
  },
});

/** Most entries `getTrending` returns, whatever the client asks for (#212). */
const TRENDING_MAX = 50;

export const getTrending = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 6), 1), TRENDING_MAX);

    const results = await ctx.db
      .query("showcaseProjects")
      .withIndex("by_status_and_upvotes", (q) => q.eq("status", "published"))
      .order("desc")
      .take(limit);

    return await toPublicEntries(ctx, results);
  },
});

/** Most entries `getFeatured` returns. */
const FEATURED_MAX = 24;
/** How many top-voted entries the fallback looks through for covers (>= FEATURED_MAX). */
const FALLBACK_WINDOW = 50;

/**
 * Entries for the landing page strip: the hand-picked ones, most recently
 * published first. Until something is featured, the most upvoted entries
 * with a screenshot stand in, so the strip never shows placeholder art.
 */
export const getFeatured = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 6), 1), FEATURED_MAX);

    let results = await ctx.db
      .query("showcaseProjects")
      .withIndex("by_status_and_featured_and_publishedAt", (q) =>
        q.eq("status", "published").eq("featured", true)
      )
      .order("desc")
      .take(limit);

    if (results.length === 0) {
      const topVoted = await ctx.db
        .query("showcaseProjects")
        .withIndex("by_status_and_upvotes", (q) => q.eq("status", "published"))
        .order("desc")
        .take(FALLBACK_WINDOW);
      results = topVoted.filter((item) => item.previewImageId).slice(0, limit);
    }

    return await toPublicEntries(ctx, results);
  },
});

// ─── Mutations ───

/**
 * Clerk user ids whose entries stay off the public pages: the e2e user pool
 * and other test accounts, as a comma-separated list in the deployment's
 * SHOWCASE_UNLISTED_OWNER_IDS. Exact ids, never email patterns, so a real
 * user can't be caught by accident. Dev leaves it unset: the feed specs need
 * their seeds listed.
 */
const unlistedOwnerIds = () =>
  (process.env.SHOWCASE_UNLISTED_OWNER_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

/**
 * High-confidence findings of the pre-export secret scan (#300) on the project's
 * stored files and public env vars, or null when the project is too large to
 * scan in one mutation. Publish runs it here so a client that skips the scan
 * dialog still can't publish a key silently. Secret env values are sealed and
 * can't be read in a mutation; the dialog's route scan covers them.
 */
const highRiskSecretFindings = async (ctx: QueryCtx, projectId: Id<"projects">) => {
  const [files, envVars] = await Promise.all([projectTextFiles(ctx, projectId), publicEnvVars(ctx, projectId)]);
  return files && scanProject(files, envVars).filter((finding) => finding.severity === "high");
};

/**
 * Refuses a publish the scan flags unless the owner chose "Continue anyway".
 * Returns what to record on the entry when they did; never a secret value.
 */
const secretScanGate = async (ctx: QueryCtx, projectId: Id<"projects">, acknowledged: boolean) => {
  const findings = await highRiskSecretFindings(ctx, projectId);
  if (findings === null) {
    if (acknowledged) return { at: Date.now(), findings: null };
    throw appError(
      "LIMIT_EXCEEDED",
      "This project is too large to scan for secrets before publishing. " +
        'Check it for keys yourself, then choose "Continue anyway" to publish.',
      { reason: "scan_too_large" },
    );
  }
  if (findings.length === 0) return undefined;
  if (acknowledged) return { at: Date.now(), findings: findings.length };
  throw appError(
    "CONFLICT",
    `The security scan found ${findings.length} likely secret(s) in this project: ${findingLocations(findings)}. ` +
      'Remove them, or choose "Continue anyway" to publish.',
    { reason: "secrets_found" },
  );
};

const listingArgs = {
  projectId: v.id("projects"),
  title: v.string(),
  description: v.string(),
  previewImageId: v.optional(v.id("_storage")),
  techStack: v.array(v.string()),
  designStyle: v.array(v.string()),
  category: v.string(),
  /** The owner chose "Continue anyway" in the secret scan dialog (#300). */
  acknowledgeSecretFindings: v.optional(v.boolean()),
};

/** Checked when a listing is written; one stored before keeps what it has until then. */
const assertListingFits = (listing: Record<"title" | "description" | "category", string> & Record<"techStack" | "designStyle", string[]>) => {
  const refuse = (message: string) => appError("INVALID_ARGUMENT", message);
  if (listing.title.length > MAX_TITLE_LENGTH) throw refuse(`The title can have at most ${MAX_TITLE_LENGTH} characters.`);
  if (listing.description.length > MAX_DESCRIPTION_LENGTH) {
    throw refuse(`The description can have at most ${MAX_DESCRIPTION_LENGTH} characters.`);
  }
  for (const tags of [listing.techStack, listing.designStyle, [listing.category]]) {
    if (tags.length > MAX_TAGS || tags.some((tag) => tag.length > MAX_TAG_LENGTH)) {
      throw refuse(`A list can have at most ${MAX_TAGS} tags, each of at most ${MAX_TAG_LENGTH} characters.`);
    }
  }
};

/**
 * A preview must be a fresh upload: an id something else holds would publish
 * someone else's blob under a public URL (#211). And it must be a picture.
 */
const assertPreviewImage = async (ctx: MutationCtx, storageId: Id<"_storage">) => {
  const { contentType } = await getUnclaimedStorage(ctx, storageId);
  if (!isChatImageType(contentType)) {
    throw appError("INVALID_ARGUMENT", "The screenshot must be a PNG, JPEG, WebP or GIF image.");
  }
};

export const publish = mutation({
  args: listingArgs,
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    await getOwnedProject(ctx, args.projectId, identity.subject);
    assertListingFits(args);
    if (args.previewImageId) await assertPreviewImage(ctx, args.previewImageId);

    if (await liveEntry(ctx, args.projectId)) {
      throw appError("CONFLICT", "Project is already published to showcase");
    }

    // Always scanned, so `acknowledgeSecretFindings` alone skips nothing.
    const secretScanAcknowledged = await secretScanGate(
      ctx,
      args.projectId,
      args.acknowledgeSecretFindings === true,
    );

    const now = Date.now();
    await recordProjectEvent(
      ctx,
      args.projectId,
      { name: "first_publish_or_export", props: { kind: "publish" } },
      { once: true },
    );

    const listing = {
      ownerName: identity.name || identity.nickname || NO_NAME,
      ownerAvatarUrl: identity.pictureUrl,
      title: args.title,
      description: args.description,
      previewImageId: args.previewImageId,
      techStack: args.techStack,
      designStyle: args.designStyle,
      category: args.category,
      status: unlistedOwnerIds().includes(identity.subject)
        ? ("unlisted" as const)
        : ("published" as const),
      publishedAt: now,
      updatedAt: now,
      secretScanAcknowledged,
      filesChangedAt: undefined,
    };

    // Republishing brings the unpublished entry back with the new listing,
    // so its votes, views and imports survive. Featuring was a pick of the
    // old listing, so it does not carry over.
    const removed = await entryWithStatus(ctx, args.projectId, "removed");
    if (removed) {
      await ctx.db.patch(removed._id, { ...listing, featured: undefined });
      await releaseBlobs(ctx, [removed.previewImageId]);
      return removed._id;
    }

    return await ctx.db.insert("showcaseProjects", {
      ...listing,
      projectId: args.projectId,
      ownerId: identity.subject,
      upvotes: 0,
      downvotes: 0,
      viewCount: 0,
      importCount: 0,
    });
  },
});

/**
 * Changes the words and the picture of a published project's entry, and marks
 * it up to date. An entry has no files of its own, so there is nothing else to
 * bring over. Without a new picture the current one stays. The files are
 * scanned as on publish; votes and the publish date are kept.
 */
export const updateEntry = mutation({
  args: listingArgs,
  returns: v.null(),
  handler: async (ctx, { projectId, previewImageId, acknowledgeSecretFindings, ...words }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    assertListingFits(words);
    if (previewImageId) await assertPreviewImage(ctx, previewImageId);

    const entry = await liveEntry(ctx, projectId);
    if (!entry) throw appError("NOT_FOUND", "This project is no longer published");
    const secretScanAcknowledged = await secretScanGate(ctx, projectId, acknowledgeSecretFindings === true);

    // A staff pick is of what was shown then, as on republish.
    const relisted =
      previewImageId !== undefined || words.title !== entry.title || words.description !== entry.description;
    await ctx.db.patch("showcaseProjects", entry._id, {
      ...words,
      ...(previewImageId ? { previewImageId } : {}),
      ...(relisted ? { featured: undefined } : {}),
      secretScanAcknowledged,
      filesChangedAt: undefined,
      updatedAt: Date.now(),
    });
    if (previewImageId) await releaseBlobs(ctx, [entry.previewImageId]);
    return null;
  },
});

export const unpublish = mutation({
  args: { id: v.id("showcaseProjects") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const item = await ctx.db.get(args.id);
    if (!item) throw appError("NOT_FOUND", "Not found");
    if (item.ownerId !== identity.subject) {
      throw appError("FORBIDDEN", "Unauthorized");
    }

    await ctx.db.patch(args.id, {
      status: "removed",
      updatedAt: Date.now(),
    });
  },
});

export const vote = mutation({
  returns: v.union(v.literal("added"), v.literal("removed"), v.literal("switched")),
  args: {
    showcaseProjectId: v.id("showcaseProjects"),
    vote: v.union(v.literal("up"), v.literal("down")),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const item = await ctx.db.get(args.showcaseProjectId);
    if (!item || item.status !== "published") {
      throw appError("NOT_FOUND", "Project not found");
    }

    const existingVote = await ctx.db
      .query("showcaseVotes")
      .withIndex("by_userId_and_showcaseProjectId", (q) =>
        q
          .eq("userId", identity.subject)
          .eq("showcaseProjectId", args.showcaseProjectId)
      )
      .unique();

    if (existingVote) {
      if (existingVote.vote === args.vote) {
        await ctx.db.delete(existingVote._id);
        const field = args.vote === "up" ? "upvotes" : "downvotes";
        await ctx.db.patch(args.showcaseProjectId, {
          [field]: Math.max(0, item[field] - 1),
          updatedAt: Date.now(),
        });
        return "removed";
      } else {
        await ctx.db.patch(existingVote._id, {
          vote: args.vote,
          createdAt: Date.now(),
        });
        const incField = args.vote === "up" ? "upvotes" : "downvotes";
        const decField = args.vote === "up" ? "downvotes" : "upvotes";
        await ctx.db.patch(args.showcaseProjectId, {
          [incField]: item[incField] + 1,
          [decField]: Math.max(0, item[decField] - 1),
          updatedAt: Date.now(),
        });
        return "switched";
      }
    } else {
      await ctx.db.insert("showcaseVotes", {
        showcaseProjectId: args.showcaseProjectId,
        userId: identity.subject,
        vote: args.vote,
        createdAt: Date.now(),
      });
      if (args.vote === "up") {
        // One event per user/entry/kind per UTC day, matching the scoring dedupe, so toggling cannot flood the window.
        const now = Date.now();
        const today = await ctx.db.query("showcaseEvents")
          .withIndex("by_userId_and_showcaseProjectId_and_kind_and_createdAt", (q) =>
            q.eq("userId", identity.subject).eq("showcaseProjectId", args.showcaseProjectId).eq("kind", "upvote")
              .gte("createdAt", Math.floor(now / DAY_MS) * DAY_MS))
          .first();
        if (!today) {
          await ctx.db.insert("showcaseEvents", {
            showcaseProjectId: args.showcaseProjectId,
            kind: "upvote",
            userId: identity.subject,
            createdAt: now,
          });
        }
      }
      const field = args.vote === "up" ? "upvotes" : "downvotes";
      await ctx.db.patch(args.showcaseProjectId, {
        [field]: item[field] + 1,
        updatedAt: Date.now(),
      });
      return "added";
    }
  },
});

const ANONYMOUS_ID = /^anon_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const incrementView = mutation({
  args: {
    id: v.id("showcaseProjects"),
    anonymousId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    const item = await ctx.db.get(args.id);
    if (!item || item.status !== "published") return;

    // Do not count the publisher's own visits
    if (identity && identity.subject === item.ownerId) {
      return;
    }

    // Anonymous ids must look like the client's own (`anon_<uuid>`), so they
    // can't collide with a Clerk subject and pre-claim a user's view (#269).
    // ponytail: fresh UUIDs still inflate the count; add a rate limit if
    // rankings (#233) start to depend on it.
    const anonymousId = args.anonymousId?.match(ANONYMOUS_ID) ? args.anonymousId : undefined;
    const viewerId = identity ? identity.subject : anonymousId;
    if (!viewerId) return;

    const existingView = await ctx.db
      .query("showcaseViews")
      .withIndex("by_userId_and_showcaseProjectId", (q) =>
        q.eq("userId", viewerId).eq("showcaseProjectId", args.id)
      )
      .unique();

    if (existingView) return;

    await ctx.db.insert("showcaseViews", {
      showcaseProjectId: args.id,
      userId: viewerId,
      viewedAt: Date.now(),
    });

    await ctx.db.patch(args.id, {
      viewCount: item.viewCount + 1,
    });
  },
});

export const importToWorkspace = mutation({
  returns: v.id("projects"),
  args: { showcaseProjectId: v.id("showcaseProjects") },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const showcaseItem = await ctx.db.get(args.showcaseProjectId);
    if (!showcaseItem || showcaseItem.status !== "published") {
      throw appError("NOT_FOUND", "Project not found");
    }
    // A source mid-deletion is gone: its files are being removed batch by batch.
    const source = await ctx.db.get("projects", showcaseItem.projectId);
    if (!source || source.deletingAt !== undefined) {
      throw appError("NOT_FOUND", "Project not found");
    }

    const newProjectId = await remixProject(
      ctx,
      showcaseItem.projectId,
      identity.subject,
      `${showcaseItem.title} (imported)`,
    );
    const now = Date.now();

    // One import per user counts, like votes and views, so re-importing can't
    // rig the "Most imported" sort (#239).
    const counted = await ctx.db
      .query("showcaseImports")
      .withIndex("by_userId_and_showcaseProjectId", (q) =>
        q.eq("userId", identity.subject).eq("showcaseProjectId", args.showcaseProjectId)
      )
      .unique();
    if (!counted) {
      if (identity.subject !== showcaseItem.ownerId) {
        await ctx.db.insert("showcaseEvents", {
          showcaseProjectId: args.showcaseProjectId,
          kind: "remix",
          userId: identity.subject,
          createdAt: now,
        });
      }
      await ctx.db.insert("showcaseImports", {
        showcaseProjectId: args.showcaseProjectId,
        userId: identity.subject,
        importedAt: now,
      });
      await ctx.db.patch(args.showcaseProjectId, {
        importCount: showcaseItem.importCount + 1,
        updatedAt: now,
      });
    }

    return newProjectId;
  },
});

export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await verifyAuth(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

// ─── Curation (internal: run from the Convex dashboard or `npx convex run`) ───

/**
 * Features an entry (see `getFeatured`), or unfeatures it. Only published
 * entries with a screenshot qualify: featured entries are meant for the
 * landing page, so they show real work, not placeholder art.
 */
export const setFeatured = internalMutation({
  args: { id: v.id("showcaseProjects"), featured: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item) throw new Error("Not found");
    if (args.featured) {
      if (item.status !== "published") throw new Error("Only published entries can be featured");
      if (!item.previewImageId) throw new Error("Add a screenshot before featuring this entry");
    }
    await ctx.db.patch(args.id, { featured: args.featured, updatedAt: Date.now() });
    return null;
  },
});

const UNLIST_BATCH = 200;

/**
 * One-off cleanup: unlists the published entries of `ownerIds` (default:
 * SHOWCASE_UNLISTED_OWNER_IDS). A dry run unless `apply` is true: it logs
 * each entry it would unlist either way, so the ids are on record for
 * `relistEntries`. Walks the published entries in batches, scheduling itself
 * until done.
 */
export const unlistTestEntries = internalMutation({
  args: {
    ownerIds: v.optional(v.array(v.string())),
    apply: v.optional(v.boolean()),
    cursor: v.optional(v.union(v.string(), v.null())),
    matched: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerIds = args.ownerIds ?? unlistedOwnerIds();
    if (ownerIds.length === 0) {
      throw new Error("Pass ownerIds or set SHOWCASE_UNLISTED_OWNER_IDS");
    }
    const apply = args.apply ?? false;
    const verb = apply ? "Unlisted" : "Would unlist";

    const page = await ctx.db
      .query("showcaseProjects")
      .withIndex("by_status_and_publishedAt", (q) => q.eq("status", "published"))
      .paginate({ cursor: args.cursor ?? null, numItems: UNLIST_BATCH });

    const matches = page.page.filter((item) => ownerIds.includes(item.ownerId));
    const now = Date.now();
    for (const item of matches) {
      console.log(`${verb} ${item._id} "${item.title}" (owner ${item.ownerId})`);
      if (apply) {
        await ctx.db.patch(item._id, { status: "unlisted", featured: false, updatedAt: now });
      }
    }
    const matched = (args.matched ?? 0) + matches.length;

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.showcase.unlistTestEntries, {
        ownerIds,
        apply,
        cursor: page.continueCursor,
        matched,
      });
      return null;
    }
    console.log(`${verb} ${matched} showcase entries`);
    return null;
  },
});

/** Undoes `unlistTestEntries` for the given entries: unlisted ones go back to published. */
export const relistEntries = internalMutation({
  args: { ids: v.array(v.id("showcaseProjects")) },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const id of args.ids) {
      const item = await ctx.db.get(id);
      if (item?.status === "unlisted") {
        await ctx.db.patch(id, { status: "published", updatedAt: Date.now() });
      }
    }
    return null;
  },
});
