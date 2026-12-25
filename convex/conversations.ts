import { getConvexSize, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type QueryCtx } from "./_generated/server";

import { verifyAuth } from "./auth";
import { activeGoal } from "./chatGoals";
import { withImageUrls } from "./chatImages";
import { withPinPictures } from "./pinnedPages";
import { withProofPictures } from "./proofPoints";
import { runningAgent } from "./checkpoints";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { readRun } from "./messageSteps";
import { CASCADE_BATCH_BYTES, CASCADE_BATCH_SIZE, deleteRows, readBatch, releaseBlobs } from "./projectCascade";
import { getOwnedProject } from "./projects";
import schema, { messageStepValidator } from "./schema";
import { waitingInProject } from "./waitingMessages";
import { MAX_OLDER_REQUESTS } from "../src/features/conversations/agent-memory";
import { DEFAULT_CONVERSATION_TITLE } from "../src/features/conversations/constants";
import { messageSnippet } from "../src/features/conversations/message-snippet";
import { MAX_RECENT_CHATS, orderRecentChats, recentChatStatus } from "../src/features/conversations/recent-chats";

/** Newest conversations listed per project (#53). */
const MAX_CONVERSATIONS_LISTED = 200;

/** Newest messages shown in one conversation (#53). */
const MAX_MESSAGES_LISTED = 500;
/** And the most bytes of them: a reply carries its run's steps, and one query may read 16 MiB. */
const MAX_MESSAGE_BYTES_LISTED = 12 * 1024 * 1024;

/** Last edited projects `listRecent` reads, and those of them it takes chats from. */
const MAX_RECENT_PROJECTS_READ = 30;
const MAX_RECENT_PROJECTS = 10;
/** Newest waiting approvals it reads, and as many of the agent's own questions; a run waits on one at a time. */
const MAX_RECENT_WAITING = 20;
/** Replies being written in one project: one of a person, and its bots'. */
const MAX_RUNNING_REPLIES = 10;
/** Paused messages it reads per project, only for which chat they are in. */
const MAX_PAUSED_READ = 10;

/** Most chats deleted at once: as many as are listed. */
const MAX_CONVERSATIONS_REMOVED = MAX_CONVERSATIONS_LISTED;

const MAX_TITLE_LENGTH = 100;

/** A chat's name as it is stored. */
export const chatTitle = (text: string) => {
  const title = text.trim();
  if (!title || title.length > MAX_TITLE_LENGTH) {
    throw appError("INVALID_ARGUMENT", `A chat's name needs 1 to ${MAX_TITLE_LENGTH} characters.`);
  }
  return title;
};

/** Results of one message search, and the messages it reads for them: a bot's are read and left out. */
const MAX_SEARCH_HITS = 20;
const MAX_SEARCH_READ = 60;
/** Longer search text is cut. */
const MAX_SEARCH_LENGTH = 100;

/** What the version history calls the checkpoint of a run whose chat was deleted. Its own label is the request. */
export const DELETED_CHAT_LABEL = "Before a run in a deleted chat";

/** The conversation, when `ownerId` owns its project. Null once it is deleted, which another tab can still show. */
const getOwnedConversation = async (
  ctx: QueryCtx,
  id: Id<"conversations">,
  ownerId: string,
) => {
  const conversation = await ctx.db.get("conversations", id);
  if (conversation) await getOwnedProject(ctx, conversation.projectId, ownerId);
  return conversation;
};

const assertNotOfBot = ({ botId }: Doc<"conversations">) => {
  if (botId) throw appError("INVALID_ARGUMENT", "A bot's chat can't be changed.");
};

/** One of the caller's own chats, to change it. */
const requireOwnChat = async (ctx: QueryCtx, id: Id<"conversations">) => {
  const identity = await verifyAuth(ctx);
  const chat = await getOwnedConversation(ctx, id, identity.subject);
  if (!chat) throw appError("NOT_FOUND", "This chat no longer exists.");
  assertNotOfBot(chat);
  return chat;
};

const assertNoRunIn = async (
  ctx: QueryCtx,
  projectId: Id<"projects">,
  ids: Set<Id<"conversations">>,
  action: string,
) => {
  const processing = ctx.db
    .query("messages")
    .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", "processing"));
  for await (const { conversationId } of processing) {
    if (ids.has(conversationId)) throw appError("CONFLICT", `Stop the running agent before ${action}.`);
  }
};

export const create = mutation({
  args: {
    projectId: v.id("projects"),
    title: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const conversationId = await ctx.db.insert("conversations", {
      projectId: args.projectId,
      title: args.title,
      updatedAt: Date.now(),
    });

    return conversationId;
  },
});

export const rename = mutation({
  args: { id: v.id("conversations"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireOwnChat(ctx, args.id);
    await ctx.db.patch("conversations", args.id, { title: chatTitle(args.title) });
    return null;
  },
});

export const setPinned = mutation({
  args: { id: v.id("conversations"), pinned: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, pinned }) => {
    await requireOwnChat(ctx, id);
    await ctx.db.patch("conversations", id, { pinnedAt: pinned ? Date.now() : undefined });
    return null;
  },
});

/** Puts a chat away, out of `getByProject`, or takes it back. A message sent in it also takes it back. */
export const setArchived = mutation({
  args: { id: v.id("conversations"), archived: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, archived }) => {
    const { projectId } = await requireOwnChat(ctx, id);
    if (archived) await assertNoRunIn(ctx, projectId, new Set([id]), "archiving its chat");
    await ctx.db.patch("conversations", id, { archivedAt: archived ? Date.now() : undefined });
    return null;
  },
});

/**
 * `fresh`: the agent reads nothing sent so far, though it stays in the chat.
 * Otherwise it reads the whole chat again.
 */
export const setFreshStart = mutation({
  args: { id: v.id("conversations"), fresh: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, fresh }) => {
    const { projectId } = await requireOwnChat(ctx, id);
    await assertNoRunIn(ctx, projectId, new Set([id]), "changing its memory");
    const last = fresh
      ? await ctx.db.query("messages").withIndex("by_conversation", (q) => q.eq("conversationId", id)).order("desc").first()
      : null;
    // Just after the last message: a run reads what was created from here on.
    await ctx.db.patch("conversations", id, { contextStartsAt: last ? last._creationTime + 0.001 : undefined });
    return null;
  },
});

/**
 * Deletes chats for good, all of them or none, and returns how many; one already
 * gone is skipped. The chats and what waits in them go at once, the rest in
 * batches (`deleteBatch`). Files, checkpoints and the credit ledger stay.
 */
export const removeMany = mutation({
  args: { projectId: v.id("projects"), ids: v.array(v.id("conversations")) },
  returns: v.number(),
  handler: async (ctx, { projectId, ids }) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, projectId, identity.subject);
    if (ids.length > MAX_CONVERSATIONS_REMOVED) {
      throw appError("LIMIT_EXCEEDED", `Delete at most ${MAX_CONVERSATIONS_REMOVED} chats at once.`);
    }
    const found = new Set<Id<"conversations">>();
    for (const id of new Set(ids)) {
      const chat = await ctx.db.get("conversations", id);
      if (!chat) continue;
      if (chat.projectId !== projectId) throw appError("NOT_FOUND", "Conversation not found");
      assertNotOfBot(chat);
      found.add(id);
    }
    if (found.size === 0) return 0;
    // The pull stops for a run made since it began (`assertPullCanWrite`), which it could no longer see.
    if (project.activePullCheckpointId) {
      throw appError("CONFLICT", "Wait until the pull from GitHub is done before deleting chats.");
    }
    await assertNoRunIn(ctx, projectId, found, "deleting its chat");

    const waiting = (await waitingInProject(ctx, projectId)).filter(({ conversationId }) => found.has(conversationId));
    await deleteRows(ctx, "queuedMessages", waiting);
    // With its waiting round gone it would never end, and the project could have no other goal.
    const goal = await activeGoal(ctx, projectId);
    if (goal && found.has(goal.conversationId)) await ctx.db.delete("chatGoals", goal._id);
    for (const id of found) await ctx.db.delete("conversations", id);
    const images = imagesOf(waiting);
    if (images.length) await ctx.scheduler.runAfter(0, internal.conversations.releaseImages, { projectId, images, cursor: null });
    await ctx.scheduler.runAfter(0, internal.conversations.deleteBatch, { projectId, ids: [...found] });
    return found.size;
  },
});

const imagesOf = (rows: Partial<Pick<Doc<"messages">, "images" | "proofPoints">>[]) => [
  ...new Set(rows.flatMap(({ images = [], proofPoints = [] }) => [...images, ...proofPoints.flatMap(({ pictureId }) => pictureId ?? [])])),
];

/** One batch of the messages and waits of deleted chats, with what hangs off them. Reschedules itself until all are gone. */
export const deleteBatch = internalMutation({
  args: { projectId: v.id("projects"), ids: v.array(v.id("conversations")) },
  returns: v.null(),
  handler: async (ctx, { projectId, ids: [conversationId, ...others] }) => {
    // Messages whose own rows don't all fit in this batch: they go in a later one.
    const unfinished = new Set<Id<"messages">>();
    const { rows, more } = await readBatch(
      ctx.db.query("messages").withIndex("by_conversation", (q) => q.eq("conversationId", conversationId)),
      async ({ _id: messageId }) => {
        const tasks = await readBatch(ctx.db
          .query("agentTasks")
          .withIndex("by_message", (q) => q.eq("messageId", messageId)));
        await deleteRows(ctx, "agentTasks", tasks.rows);
        const questions = await readBatch(ctx.db
          .query("runQuestions")
          .withIndex("by_messageId_and_invocationId", (q) => q.eq("messageId", messageId)));
        await deleteRows(ctx, "runQuestions", questions.rows);
        const reports = await readBatch(ctx.db
          .query("runReports")
          .withIndex("by_messageId_and_kind", (q) => q.eq("messageId", messageId)));
        await deleteRows(ctx, "runReports", reports.rows);
        if (tasks.more || questions.more || reports.more) unfinished.add(messageId);
        return [...tasks.rows, ...questions.rows, ...reports.rows].reduce((bytes, row) => bytes + getConvexSize(row), 0);
      },
    );
    const messages = rows.filter(({ _id }) => !unfinished.has(_id));
    for (const { _id: messageId } of messages) {
      const checkpoint = await ctx.db
        .query("checkpoints")
        .withIndex("by_message", (q) => q.eq("messageId", messageId))
        .first();
      if (checkpoint) {
        await ctx.db.patch("checkpoints", checkpoint._id, { messageId: undefined, label: DELETED_CHAT_LABEL });
      }
    }
    await deleteRows(ctx, "messages", messages);
    // One that still goes on ends with its row: `watch-for-chat` stops when it finds none.
    const waits = await readBatch(ctx.db
      .query("chatWaits")
      .withIndex("by_conversationId_and_closed", (q) => q.eq("conversationId", conversationId)));
    await deleteRows(ctx, "chatWaits", waits.rows);
    const goals = await ctx.db
      .query("chatGoals")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversationId))
      .take(CASCADE_BATCH_SIZE);
    await deleteRows(ctx, "chatGoals", goals);

    const images = imagesOf(messages);
    if (images.length) await ctx.scheduler.runAfter(0, internal.conversations.releaseImages, { projectId, images, cursor: null });
    const ids = more || unfinished.size > 0 || waits.more || goals.length === CASCADE_BATCH_SIZE ? [conversationId, ...others] : others;
    if (ids.length) await ctx.scheduler.runAfter(0, internal.conversations.deleteBatch, { projectId, ids });
    return null;
  },
});

/**
 * Deletes pictures of deleted messages that no message still shows. Nothing
 * indexes a picture's messages, so this walks the project's requests page by
 * page and drops the pictures it meets. One sent meanwhile comes last, on the
 * page read in the transaction that deletes.
 */
export const releaseImages = internalMutation({
  args: {
    projectId: v.id("projects"),
    images: v.array(v.id("_storage")),
    cursor: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { projectId, images, cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("messages")
      // Requests have no status.
      .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", undefined))
      .paginate({ cursor, numItems: CASCADE_BATCH_SIZE, maximumBytesRead: CASCADE_BATCH_BYTES });
    const used = new Set(imagesOf([...page, ...(isDone ? await waitingInProject(ctx, projectId) : [])]));
    const unused = images.filter((id) => !used.has(id));
    const free = isDone ? unused.slice(0, CASCADE_BATCH_SIZE) : [];
    for (const storageId of free) {
      const image = await ctx.db
        .query("chatImages")
        .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
        .unique();
      if (image) await ctx.db.delete("chatImages", image._id);
    }
    await releaseBlobs(ctx, free);
    const rest = unused.slice(free.length);
    if (rest.length) {
      await ctx.scheduler.runAfter(0, internal.conversations.releaseImages, {
        projectId, images: rest, cursor: isDone ? cursor : continueCursor,
      });
    }
    return null;
  },
});

/** Null once the chat is deleted; a chat the caller may not see is refused. */
export const getById = query({
  args: {
    id: v.id("conversations"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    return await getOwnedConversation(ctx, args.id, identity.subject);
  },
});

/** The user's own chats that are not put away, newest first. A bot's conversations are left out: the newest one opens by default. */
export const getByProject = query({
  args: {
    projectId: v.id("projects"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    await getOwnedProject(ctx, args.projectId, identity.subject);

    return await ctx.db
      .query("conversations")
      .withIndex("by_projectId_and_botId_and_archivedAt", (q) =>
        q.eq("projectId", args.projectId).eq("botId", undefined).eq("archivedAt", undefined))
      .order("desc")
      .take(MAX_CONVERSATIONS_LISTED);
  },
});

/** The user's own chats that are put away, the last one first. */
export const listArchived = query({
  args: { projectId: v.id("projects") },
  returns: v.array(schema.tables.conversations.validator.extend({
    _id: v.id("conversations"),
    _creationTime: v.number(),
  })),
  handler: async (ctx, { projectId }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    return await ctx.db
      .query("conversations")
      .withIndex("by_projectId_and_botId_and_archivedAt", (q) =>
        q.eq("projectId", projectId).eq("botId", undefined).gt("archivedAt", 0))
      .order("desc")
      .take(MAX_CONVERSATIONS_LISTED);
  },
});

/**
 * The dashboard's recent chats, those that need the owner first (see
 * recent-chats.ts). Left out: a bot's chats, archived ones and untouched new ones.
 * Runs again when one of these chats, or a run, question or paused message in
 * its project, starts or ends: never while a reply is written, whose steps and
 * text have their own tables. A query isn't rerun as time passes, so the page
 * decides when a question has expired.
 * shortcut: a chat doesn't mark its project edited, so one in a project outside
 * the last edited ones is missed; put the owner on `conversations` if that shows up.
 */
export const listRecent = query({
  args: {},
  returns: v.array(
    v.object({
      conversationId: v.id("conversations"),
      projectId: v.id("projects"),
      title: v.string(),
      projectName: v.string(),
      updatedAt: v.number(),
      running: v.boolean(),
      paused: v.boolean(),
      approvalExpiresAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const { subject: ownerId } = await verifyAuth(ctx);
    const isListed = (project: Doc<"projects">) =>
      project.ownerId === ownerId && project.deletingAt === undefined && project.archivedAt === undefined;

    const approvals = await ctx.db
      .query("mcpApprovals")
      .withIndex("by_owner_and_status", (q) => q.eq("ownerId", ownerId).eq("status", "pending"))
      .order("desc")
      .take(MAX_RECENT_WAITING);
    const questions = await ctx.db
      .query("runQuestions")
      .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", ownerId).eq("status", "pending"))
      .order("desc")
      .take(MAX_RECENT_WAITING);
    const waiting = [...approvals, ...questions];
    const lastEdited = await ctx.db
      .query("projects")
      .withIndex("by_ownerId_and_updatedAt", (q) => q.eq("ownerId", ownerId))
      .order("desc")
      .take(MAX_RECENT_PROJECTS_READ);
    const projects = lastEdited.filter(isListed).slice(0, MAX_RECENT_PROJECTS);
    // A run waiting for an answer doesn't edit its project.
    for (const projectId of new Set(waiting.map((row) => row.projectId))) {
      if (projects.some(({ _id }) => _id === projectId)) continue;
      const project = await ctx.db.get("projects", projectId);
      if (project && isListed(project)) projects.push(project);
    }

    const chats = await Promise.all(
      projects.map(async ({ _id: projectId, name: projectName }) => {
        const conversations = await ctx.db
          .query("conversations")
          .withIndex("by_projectId_and_botId_and_archivedAt_and_updatedAt", (q) =>
            q.eq("projectId", projectId).eq("botId", undefined).eq("archivedAt", undefined),
          )
          .order("desc")
          .take(MAX_RECENT_CHATS);
        // Still empty: a reply gets its text when it ends.
        const replies = await ctx.db
          .query("messages")
          .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", "processing"))
          .take(MAX_RUNNING_REPLIES);
        const paused = await ctx.db
          .query("queuedMessages")
          .withIndex("by_projectId_and_paused_and_position", (q) => q.eq("projectId", projectId).gt("paused", undefined))
          .take(MAX_PAUSED_READ);
        return conversations.map(({ _id: conversationId, title, updatedAt }) => {
          const running = replies.filter((reply) => reply.conversationId === conversationId);
          const waitsFor = waiting.find(({ messageId }) => running.some(({ _id }) => _id === messageId));
          return {
            conversationId,
            projectId,
            title,
            projectName,
            updatedAt,
            running: running.length > 0,
            paused: paused.some((message) => message.conversationId === conversationId),
            approvalExpiresAt: waitsFor?.expiresAt,
          };
        });
      }),
    );
    // At 0 every question still waits; the page drops the expired ones.
    return orderRecentChats(
      chats.flat().filter((chat) => chat.title !== DEFAULT_CONVERSATION_TITLE || recentChatStatus(chat, 0) !== "idle"),
      0,
    ).slice(0, MAX_RECENT_CHATS);
  },
});

/**
 * Requests before their reply, also those sent while it was written (ADR 0020),
 * so a client that doesn't know them still finds the reply last.
 */
const inReadingOrder = (messages: Doc<"messages">[]) => {
  const steers = messages.filter(({ steeredInto }) => steeredInto);
  if (steers.length === 0) return messages;
  return messages.flatMap((message) =>
    message.steeredInto ? [] : [...steers.filter(({ steeredInto }) => steeredInto === message._id), message]);
};

export const getMessages = query({
  args: {
    conversationId: v.id("conversations"),
  },
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    // The messages of a deleted chat go in batches, so it is empty from the start.
    if (!(await getOwnedConversation(ctx, args.conversationId, identity.subject))) return [];

    const { page } = await ctx.db
      .query("messages")
      .withIndex("by_conversationId_and_replacedAt", (q) =>
        q.eq("conversationId", args.conversationId).eq("replacedAt", undefined)
      )
      .order("desc")
      .paginate({ cursor: null, numItems: MAX_MESSAGES_LISTED, maximumBytesRead: MAX_MESSAGE_BYTES_LISTED });

    return await withPinPictures(ctx, await withProofPictures(ctx, await withImageUrls(ctx, inReadingOrder(page.reverse()))));
  },
});

/**
 * Messages of the user's own chats in a project that hold the searched words,
 * best match first, archived chats included. Left out: a bot's chats, deleted
 * chats and replaced messages.
 */
export const searchMessages = query({
  args: { projectId: v.id("projects"), text: v.string() },
  returns: v.array(v.object({
    messageId: v.id("messages"),
    /** Where the chat shows it: the reply it was sent into, or itself. */
    shownIn: v.id("messages"),
    conversationId: v.id("conversations"),
    title: v.string(),
    archived: v.boolean(),
    role: v.union(v.literal("user"), v.literal("assistant")),
    createdAt: v.number(),
    snippet: v.string(),
  })),
  handler: async (ctx, { projectId, text }) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, projectId, identity.subject);
    const search = text.trim().slice(0, MAX_SEARCH_LENGTH);
    if (!search) return [];

    const chats = new Map<Id<"conversations">, Doc<"conversations"> | null>();
    const hits = [];
    let read = 0;
    let bytes = 0;
    const found = ctx.db.query("messages").withSearchIndex("search_content", (q) =>
      q.search("content", search).eq("projectId", projectId).eq("replacedAt", undefined));
    for await (const message of found) {
      const { conversationId } = message;
      let chat = chats.get(conversationId);
      if (chat === undefined) {
        chat = await ctx.db.get("conversations", conversationId);
        chats.set(conversationId, chat);
      }
      if (chat && !chat.botId) {
        hits.push({
          messageId: message._id,
          shownIn: message.steeredInto ?? message._id,
          conversationId,
          title: chat.title,
          archived: chat.archivedAt !== undefined,
          role: message.role,
          createdAt: message._creationTime,
          snippet: messageSnippet(message.content, search),
        });
      }
      read += 1;
      // A message carries its run's steps, so a count alone could pass the read limit.
      bytes += getConvexSize(message);
      if (hits.length === MAX_SEARCH_HITS || read === MAX_SEARCH_READ || bytes >= CASCADE_BATCH_BYTES) break;
    }
    return hits;
  },
});

/**
 * The user's newest requests created before `before`, oldest first, for the
 * agent's memory of what its recent messages no longer hold. Replaced ones are left out.
 */
export const olderRequests = query({
  args: {
    internalKey: v.string(),
    conversationId: v.id("conversations"),
    before: v.number(),
  },
  returns: v.array(v.object({
    _id: v.id("messages"),
    _creationTime: v.number(),
    content: v.string(),
    steeredInto: v.optional(v.id("messages")),
  })),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);

    const requests = await ctx.db
      .query("messages")
      .withIndex("by_conversationId_and_role_and_replacedAt", (q) =>
        q
          .eq("conversationId", args.conversationId)
          .eq("role", "user")
          .eq("replacedAt", undefined)
          .lt("_creationTime", args.before)
      )
      .order("desc")
      .take(MAX_OLDER_REQUESTS);
    return requests
      .reverse()
      .map(({ _id, _creationTime, content, steeredInto }) => ({ _id, _creationTime, content, steeredInto }));
  },
});

/**
 * The project's in-flight agent run with its live steps, or null when none is
 * running. Re-sent on every step, so a reader that only needs to know whether a
 * run is going uses `getRunState`. `firstBuild`: the project was seeded at
 * creation and no run has written files yet (#338), which package.json can't tell.
 */
export const getActiveRun = query({
  args: {
    projectId: v.id("projects"),
    /** An answer beside the run, for its own steps (ADR 0024). */
    messageId: v.optional(v.id("messages")),
  },
  returns: v.union(
    v.object({
      messageId: v.id("messages"),
      steps: v.array(messageStepValidator),
      firstBuild: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);

    const project = await getOwnedProject(ctx, args.projectId, identity.subject);

    const message = args.messageId
      ? await ctx.db.get("messages", args.messageId)
      : await runningAgent(ctx, project._id);
    // The caller owns this project, not every reply it can name.
    if (message?.status !== "processing" || message.projectId !== project._id) return null;

    const { steps = [] } = await readRun(ctx, message);
    return { messageId: message._id, steps, firstBuild: project.firstBuildPending === true };
  },
});

/** Whether a run is going and is a bot's, and whether the first build is pending, for the IDE shell. Steps don't change it. */
export const getRunState = query({
  args: {
    projectId: v.id("projects"),
  },
  returns: v.object({ isRunning: v.boolean(), byBot: v.boolean(), firstBuild: v.boolean() }),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    const project = await getOwnedProject(ctx, args.projectId, identity.subject);
    const run = await runningAgent(ctx, project._id);
    return {
      isRunning: run !== null,
      byBot: run !== null && (await ctx.db.get("conversations", run.conversationId))?.botId !== undefined,
      firstBuild: project.firstBuildPending === true,
    };
  },
});
