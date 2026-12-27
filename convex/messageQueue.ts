import { v } from "convex/values";

import { detectCredential } from "../src/features/integrations/credential-guard";
import { MAX_CHAT_IMAGES } from "../src/features/conversations/chat-images";
import { GOAL_STOPS } from "../src/features/conversations/goal";
import { MAX_QUEUED_MESSAGES, combineTexts } from "../src/features/conversations/message-queue";
import { MAX_SELECTED_ELEMENTS } from "../src/features/conversations/selected-elements";
import { isImporting } from "../src/features/projects/utils/import-going";
import { MAX_PROMPT_LENGTH } from "../src/lib/prompt-limit";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordRunStarted } from "./activationEvents";
import { verifyAuth } from "./auth";
import { activeGoal, queueGoalRound, startGoal, stopGoal } from "./chatGoals";
import { assertOwnedImages, withImageUrls } from "./chatImages";
import { runningAgent } from "./checkpoints";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { getOwnedProject } from "./projects";
import { findReplaced, replaceMessages, replaceValidator } from "./rerun";
import { runModelValidator, selectedElementValidator } from "./schema";
import { MAX_QUEUED_PER_PROJECT, goingOn, waitingIn, waitingInProject } from "./waitingMessages";

/**
 * Messages sent while a run is going, a person's or a bot's, or while the project
 * is being imported, wait here and start one after another (ADR 0020). `send` is the one place a person's run begins, so a
 * project never has two, and a waiting message starts at most once. A question
 * asked beside the run is answered at once, by a run that can't write (ADR 0024).
 */

/** Newest messages `readSteers` looks through for those added to its run. */
const MAX_READ_BACK = 50;

/** Why the queue waits for the user, as shown. */
export const QUEUE_PAUSES = {
  cancelled: "You stopped the run.",
  error: "The last run ended with a problem.",
  limit: "The last run reached a limit.",
  unstarted: "The next message couldn't be started.",
  importFailed: "The import failed.",
} as const;

/** Longest import error shown with a paused queue. The notice above the project has the whole text. */
const MAX_PAUSE_ERROR = 200;

/** Pauses what was sent during an import that failed, with the import's own reason when it is short. */
export const pauseForFailedImport = (ctx: MutationCtx, projectId: Id<"projects">, error?: string) =>
  pauseQueue(ctx, projectId, [QUEUE_PAUSES.importFailed, error && error.length <= MAX_PAUSE_ERROR && error].filter(Boolean).join(" "));

/** A goal's round doesn't wait for the user: its goal stops, so nothing more is spent. */
const pauseRow = (ctx: MutationCtx, { _id, goalId }: Doc<"queuedMessages">, reason: string) =>
  goalId ? stopGoal(ctx, goalId, reason) : ctx.db.patch("queuedMessages", _id, { paused: reason });

/** Keeps every waiting message, but none starts by itself any more. One added later does. A waiting goal stops. */
export async function pauseQueue(ctx: MutationCtx, projectId: Id<"projects">, reason: string) {
  // One more than the user's own: a goal's round comes after them.
  for (const row of await goingOn(ctx, projectId).take(MAX_QUEUED_PER_PROJECT + 1)) await pauseRow(ctx, row, reason);
}


export const pauseUnstarted = internalMutation({
  args: { queuedId: v.id("queuedMessages") },
  returns: v.null(),
  handler: async (ctx, { queuedId }) => {
    const queued = await ctx.db.get("queuedMessages", queuedId);
    if (!queued || queued.paused !== undefined || (await runGoing(ctx, queued.projectId))) return null;
    // A bot's run can end during an import, whose own end starts the message.
    const project = await ctx.db.get("projects", queued.projectId);
    if (!project || isImporting(project)) return null;
    await pauseQueue(ctx, queued.projectId, QUEUE_PAUSES.unstarted);
    return null;
  },
});

/**
 * What was added to a run that ended before reading it goes first of all that
 * waits, in the order it was sent.
 */
export async function releaseSteers(ctx: MutationCtx, { _id, projectId, conversationId }: Doc<"messages">) {
  const waiting = await waitingIn(ctx, conversationId);
  const steers = waiting.filter(({ steer }) => steer === _id);
  if (steers.length === 0) return;
  const first = await goingOn(ctx, projectId).first();
  const before = Math.min(...[...waiting, ...(first ? [first] : [])].map(({ position }) => position)) - steers.length;
  for (const [index, row] of steers.entries()) {
    await ctx.db.patch("queuedMessages", row._id, { steer: undefined, position: before + index });
  }
}

/** Whether a question asked beside the project's run is being answered. */
async function answering(ctx: QueryCtx, projectId: Id<"projects">) {
  const processing = ctx.db
    .query("messages")
    .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", "processing"));
  for await (const { aside } of processing) if (aside) return true;
  return false;
}

/** The run going in the project, with its reply. A bot's has none between its admission and its start. */
async function runGoing(ctx: QueryCtx, projectId: Id<"projects">) {
  const reply = await runningAgent(ctx, projectId);
  if (reply) return { reply };
  const botRun = await ctx.db
    .query("botRuns")
    .withIndex("by_projectId_and_status", (q) => q.eq("projectId", projectId).eq("status", "running"))
    .first();
  return botRun ? { reply: null } : null;
}


// ─── Server ───

/** The message to start: the first that goes by itself, or the one its owner picked. */
export const next = query({
  args: { internalKey: v.string(), projectId: v.id("projects"), queuedId: v.optional(v.id("queuedMessages")) },
  handler: async (ctx, { internalKey, projectId, queuedId }) => {
    validateInternalKey(internalKey);
    const queued = queuedId ? await ctx.db.get("queuedMessages", queuedId) : await goingOn(ctx, projectId).first();
    const project = await ctx.db.get("projects", projectId);
    return queued?.projectId === projectId && project ? { ...queued, ownerId: project.ownerId } : null;
  },
});

/** The project of a waiting message, when `ownerId` owns it. */
export const projectOf = query({
  args: { internalKey: v.string(), ownerId: v.string(), queuedId: v.string() },
  returns: v.union(v.null(), v.object({ projectId: v.id("projects"), queuedId: v.id("queuedMessages") })),
  handler: async (ctx, args) => {
    validateInternalKey(args.internalKey);
    const id = ctx.db.normalizeId("queuedMessages", args.queuedId);
    const queued = id && (await ctx.db.get("queuedMessages", id));
    const project = queued && (await ctx.db.get("projects", queued.projectId));
    return project?.ownerId === args.ownerId && project.deletingAt === undefined
      ? { projectId: project._id, queuedId: queued!._id }
      : null;
  },
});

export const pause = mutation({
  args: {
    internalKey: v.string(),
    projectId: v.id("projects"),
    /** Only this one: its owner tried to send it. */
    queuedId: v.optional(v.id("queuedMessages")),
    /** Shown to the user; left out, the user stopped it. */
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, projectId, queuedId, reason = QUEUE_PAUSES.cancelled }) => {
    validateInternalKey(internalKey);
    if (!queuedId) await pauseQueue(ctx, projectId, reason);
    else {
      const row = await ctx.db.get("queuedMessages", queuedId);
      if (row) await pauseRow(ctx, row, reason);
    }
    return null;
  },
});

/** What was added to a run and is in the chat since `after`, oldest first. */
const steersInChat = async (ctx: QueryCtx, { _id, _creationTime, conversationId }: Doc<"messages">, after = _creationTime) =>
  // From the newest back: only questions asked beside the run (ADR 0024) can lie between them.
  (await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId).gt("_creationTime", after))
    .order("desc")
    .take(MAX_READ_BACK)).reverse().filter(({ steeredInto }) => steeredInto === _id);

/** Whether `readSteers` would give the run anything. */
export const hasUnreadSteers = async (ctx: QueryCtx, reply: Doc<"messages">, { after, images }: { after?: number; images: boolean }) =>
  (await waitingIn(ctx, reply.conversationId)).some((row) => row.steer === reply._id && (images || !row.images?.length))
  || (await steersInChat(ctx, reply, after)).length > 0;

/**
 * What was added to a run since `after`, which its turn is about to read
 * (ADR 0020). Each goes from the queue into the chat here, in one transaction.
 * One a lost answer hid is given again next turn, because `after` is what the
 * run really got.
 */
export const readSteers = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    after: v.optional(v.number()),
    /** False leaves those with pictures waiting: the run's model can't read them. */
    images: v.boolean(),
  },
  returns: v.array(v.object({
    content: v.string(),
    imageUrls: v.optional(v.array(v.string())),
    elements: v.optional(v.array(selectedElementValidator)),
    sentAt: v.number(),
  })),
  handler: async (ctx, { internalKey, messageId, after, images: readsImages }) => {
    validateInternalKey(internalKey);
    const reply = await ctx.db.get("messages", messageId);
    if (reply?.status !== "processing") return [];
    const { conversationId, projectId } = reply;
    for (const { _id, steer, content, images, elements } of await waitingIn(ctx, conversationId)) {
      if (steer !== messageId || (images?.length && !readsImages)) continue;
      await ctx.db.insert("messages", {
        conversationId, projectId, role: "user", content, steeredInto: messageId,
        ...(images ? { images } : {}),
        ...(elements ? { elements } : {}),
      });
      await ctx.db.delete("queuedMessages", _id);
    }
    return (await withImageUrls(ctx, await steersInChat(ctx, reply, after)))
      .map(({ content, imageUrls, elements, _creationTime }) => ({ content, imageUrls, elements, sentAt: _creationTime }));
  },
});

/**
 * Sends a person's message, new or `queued`. While a run is going in the
 * project, or its files are being imported, it waits; otherwise its two messages are created here and the
 * waiting row goes, in one transaction. Without `runModel` it only waits or
 * says "idle": the caller asks that before it takes anything for the run.
 */
export const send = mutation({
  args: {
    internalKey: v.string(),
    ownerId: v.string(),
    conversationId: v.id("conversations"),
    content: v.string(),
    images: v.optional(v.array(v.id("_storage"))),
    elements: v.optional(v.array(selectedElementValidator)),
    mode: v.optional(v.union(v.literal("plan"), v.literal("swarm"))),
    model: v.optional(v.object({ keyId: v.optional(v.string()), modelId: v.string() })),
    source: v.optional(v.literal("fix")),
    /** The waiting message this is, as the caller read it. `asked`: its owner pressed "Send now". */
    queued: v.optional(v.object({ id: v.id("queuedMessages"), version: v.number(), asked: v.boolean() })),
    /** Goes into the work of this chat's run, if one is going. Otherwise it is sent as usual. */
    steer: v.optional(v.boolean()),
    /** Asks beside this chat's run, if one is going: answered at once and read-only (ADR 0024). Otherwise it is sent as usual. */
    aside: v.optional(v.boolean()),
    /** Starts a goal with these limits, whose first round is this message. */
    goal: v.optional(v.object({ maxRounds: v.number(), maxCredits: v.number() })),
    /** Takes the place of an earlier request and everything after it. Never waits. */
    replace: v.optional(replaceValidator),
    runModel: v.optional(runModelValidator),
  },
  returns: v.union(
    v.object({ state: v.literal("started"), messageId: v.id("messages"), goalId: v.optional(v.id("chatGoals")) }),
    // wakes: the swarm reply it was added to, whose main agent may be waiting for its helpers (ADR 0027).
    v.object({ state: v.literal("queued"), queuedId: v.id("queuedMessages"), wakes: v.optional(v.id("messages")) }),
    // idle: nothing runs. full: too many wait. gone: the waiting message was edited, paused, removed or started.
    // goal: the project already has a goal that goes on. answering: another question asked beside the run is still being answered.
    v.object({ state: v.union(v.literal("idle"), v.literal("full"), v.literal("gone"), v.literal("goal"), v.literal("answering")) }),
    // Only with `replace`, which then changed nothing. See RERUN_REFUSALS.
    v.object({ state: v.union(v.literal("busy"), v.literal("changed"), v.literal("tooFar")) }),
  ),
  handler: async (ctx, { internalKey, ownerId, queued, steer, aside, goal: limits, replace, runModel, ...message }) => {
    validateInternalKey(internalKey);
    const { conversationId, content, images, elements, model, source } = message;
    const conversation = await ctx.db.get("conversations", conversationId);
    if (!conversation) throw appError("NOT_FOUND", "Conversation not found");
    const { projectId } = conversation;
    const project = await getOwnedProject(ctx, projectId, ownerId);
    // A lead chat only plans and starts other chats.
    const mode = conversation.lead ? "plan" as const : message.mode;
    if (images?.length) await assertOwnedImages(ctx, images, { projectId, ownerId });

    const row = queued && (await ctx.db.get("queuedMessages", queued.id));
    if (
      queued &&
      (!row || row.conversationId !== conversationId || row.version !== queued.version || (row.paused !== undefined && !queued.asked))
    ) {
      return { state: "gone" as const };
    }

    if (aside && (limits || replace || queued)) throw appError("INVALID_ARGUMENT", "A question beside a run can't start a goal, replace a request or wait.");
    if (limits) {
      if (mode || steer || queued || images?.length || elements?.length) throw appError("INVALID_ARGUMENT", "A goal starts with a new Build message.");
      if (await activeGoal(ctx, projectId)) return { state: "goal" as const };
    }
    // In the transaction that stores its first message, so a refused send leaves no goal behind.
    const newGoal = async () =>
      limits && (await startGoal(ctx, { conversation, ownerId, text: content, model, limits }));

    const running = await runGoing(ctx, projectId);
    const beside = aside === true && running?.reply?.conversationId === conversationId;
    if (beside && (await answering(ctx, projectId))) return { state: "answering" as const };
    // A chat that is written to is no longer put away, also when the message only waits.
    const unarchive = async () => {
      if (conversation.archivedAt !== undefined) await ctx.db.patch("conversations", conversationId, { archivedAt: undefined });
    };
    // An answer that is still being written would stay behind when its request is replaced.
    if (replace && (await answering(ctx, projectId))) return { state: "busy" as const };
    // An import starts by deleting every file, so a run beside it would lose its work.
    if ((running && !beside) || isImporting(project)) {
      if (replace) return { state: "busy" as const };
      if (row) {
        await unarchive();
        if (row.paused !== undefined) await ctx.db.patch("queuedMessages", row._id, { paused: undefined });
        return { state: "queued" as const, queuedId: row._id };
      }
      const waiting = (await waitingIn(ctx, conversationId)).filter(({ goalId }) => !goalId);
      const inProject = (await waitingInProject(ctx, projectId)).filter(({ goalId }) => !goalId);
      if (waiting.length >= MAX_QUEUED_MESSAGES || inProject.length >= MAX_QUEUED_PER_PROJECT) {
        return { state: "full" as const };
      }
      const waitingGoal = await newGoal();
      if (waitingGoal) {
        await unarchive();
        return { state: "queued" as const, queuedId: await queueGoalRound(ctx, { _id: waitingGoal, projectId, conversationId, model }, content) };
      }
      const steered = steer && running?.reply?.conversationId === conversationId ? running.reply : undefined;
      const queuedId = await ctx.db.insert("queuedMessages", {
        projectId, conversationId, content,
        ...(images?.length ? { images } : {}),
        ...(elements?.length ? { elements } : {}),
        ...(mode ? { mode } : {}),
        ...(model ? { model } : {}),
        ...(source ? { source } : {}),
        ...(steered ? { steer: steered._id } : {}),
        position: Math.max(Date.now(), (waiting.at(-1)?.position ?? 0) + 1),
        version: 0,
      });
      await unarchive();
      return { state: "queued" as const, queuedId, ...(steered?.mode === "swarm" ? { wakes: steered._id } : {}) };
    }
    const replaced = replace && (await findReplaced(ctx, conversation, replace));
    if (typeof replaced === "string") return { state: replaced };
    if (!runModel) return { state: "idle" as const };

    const goalId = row?.goalId ?? (await newGoal());
    if (replaced) await replaceMessages(ctx, conversation, replaced);
    if (row) await ctx.db.delete("queuedMessages", row._id);
    await ctx.db.insert("messages", {
      conversationId, projectId, role: "user", content,
      ...(images?.length ? { images } : {}),
      ...(elements?.length ? { elements } : {}),
      ...(beside ? { aside: true as const } : {}),
    });
    const messageId = await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing", runModel, ...(mode ? { mode } : {}),
      // Read-only whatever the caller says: two runs never write the same files.
      ...(beside ? { aside: true, mode: "plan" } as const : {}),
      ...(goalId ? { goalId } : {}),
      ...(row?.leadId ? { leadId: row.leadId } : {}),
    });
    if (!beside) await recordRunStarted(ctx, projectId);
    await ctx.db.patch("conversations", conversationId, { updatedAt: Date.now(), archivedAt: undefined });
    return { state: "started" as const, messageId, ...(goalId ? { goalId } : {}) };
  },
});

// ─── The chat's list ───

const requireOwnedQueued = async (ctx: QueryCtx, id: Id<"queuedMessages">) => {
  const identity = await verifyAuth(ctx);
  const queued = await ctx.db.get("queuedMessages", id);
  if (!queued) throw appError("NOT_FOUND", "This message is no longer waiting.");
  await getOwnedProject(ctx, queued.projectId, identity.subject);
  return queued;
};

const ownedWaiting = async (ctx: QueryCtx, conversationId: Id<"conversations">) => {
  const identity = await verifyAuth(ctx);
  const conversation = await ctx.db.get("conversations", conversationId);
  // Deleted, maybe while another tab shows it: nothing waits there.
  if (!conversation) return [];
  await getOwnedProject(ctx, conversation.projectId, identity.subject);
  return await waitingIn(ctx, conversationId);
};

/** What waits in a conversation, first one first: what was added to its run, then what starts after it. */
export const list = query({
  args: { conversationId: v.id("conversations") },
  returns: v.array(v.object({
    _id: v.id("queuedMessages"),
    content: v.string(),
    imageCount: v.number(),
    elementCount: v.number(),
    mode: v.optional(v.union(v.literal("plan"), v.literal("swarm"))),
    paused: v.optional(v.string()),
    steer: v.boolean(),
    /** A goal's next round: it can only be removed, which stops the goal. */
    goal: v.optional(v.boolean()),
  })),
  handler: async (ctx, { conversationId }) =>
    (await ownedWaiting(ctx, conversationId)).map(({ _id, content, images, elements, mode, paused, steer, goalId }) => ({
      _id, content, imageCount: images?.length ?? 0, elementCount: elements?.length ?? 0, mode, paused, steer: steer !== undefined,
      ...(goalId ? { goal: true } : {}),
    })).sort((a, b) => Number(b.steer) - Number(a.steer)),
});

const assertContent = (content: string, { images, elements }: Pick<Doc<"queuedMessages">, "images" | "elements">) => {
  if (!content.trim() && !images?.length && !elements?.length) {
    throw appError("INVALID_ARGUMENT", "Write something, or remove the message.");
  }
  if (content.length > MAX_PROMPT_LENGTH) {
    throw appError("INVALID_ARGUMENT", `Keep a message under ${MAX_PROMPT_LENGTH.toLocaleString("en-US")} characters.`);
  }
  if (detectCredential(content).detected) {
    throw appError("INVALID_ARGUMENT", "Credentials cannot be sent in chat. Use the secure Integrations flow.");
  }
};

const assertOwnMessage = ({ goalId }: Doc<"queuedMessages">) => {
  if (goalId) throw appError("INVALID_ARGUMENT", "This is the next round of your goal. You can only remove it.");
};

export const update = mutation({
  args: { id: v.id("queuedMessages"), content: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, content }) => {
    const queued = await requireOwnedQueued(ctx, id);
    assertOwnMessage(queued);
    assertContent(content, queued);
    await ctx.db.patch("queuedMessages", id, { content, version: queued.version + 1 });
    return null;
  },
});

/** Swaps a message with the one before or after it in its conversation. */
export const move = mutation({
  args: { id: v.id("queuedMessages"), direction: v.union(v.literal("up"), v.literal("down")) },
  returns: v.null(),
  handler: async (ctx, { id, direction }) => {
    const queued = await requireOwnedQueued(ctx, id);
    assertOwnMessage(queued);
    if (queued.steer) return null;
    const waiting = (await waitingIn(ctx, queued.conversationId)).filter(({ steer, goalId }) => !steer && !goalId);
    const other = waiting[waiting.findIndex((row) => row._id === id) + (direction === "up" ? -1 : 1)];
    if (!other) return null;
    await ctx.db.patch("queuedMessages", id, { position: other.position });
    await ctx.db.patch("queuedMessages", other._id, { position: queued.position });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("queuedMessages") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const { goalId } = await requireOwnedQueued(ctx, id);
    // Takes its waiting round along.
    if (goalId) await stopGoal(ctx, goalId, GOAL_STOPS.removed);
    else await ctx.db.delete("queuedMessages", id);
    return null;
  },
});

/** Makes everything that starts after a conversation's run one message, in the first one's place, with the last one's model and mode. */
export const combine = mutation({
  args: { conversationId: v.id("conversations") },
  returns: v.null(),
  handler: async (ctx, { conversationId }) => {
    const waiting = (await ownedWaiting(ctx, conversationId)).filter(({ steer, goalId }) => !steer && !goalId);
    if (waiting.length < 2) return null;
    // The task counts toward its lead's credit limit, which a swarm's run isn't held to.
    if (waiting.some(({ leadId }) => leadId) && waiting.some(({ mode }) => mode === "swarm")) {
      throw appError("INVALID_ARGUMENT", "A task from a lead chat can't be combined with a swarm message.");
    }
    const [first, ...rest] = waiting;
    const { model, mode } = waiting[waiting.length - 1];
    const content = combineTexts(waiting.map((row) => row.content));
    const images = waiting.flatMap((row) => row.images ?? []);
    const elements = waiting.flatMap((row) => row.elements ?? []);
    if (images.length > MAX_CHAT_IMAGES || elements.length > MAX_SELECTED_ELEMENTS || content.length > MAX_PROMPT_LENGTH) {
      throw appError("INVALID_ARGUMENT", "Together these are too much for one message. Remove some first.");
    }
    assertContent(content, { images, elements });
    await ctx.db.patch("queuedMessages", first._id, {
      content, model, mode,
      images: images.length ? images : undefined,
      elements: elements.length ? elements : undefined,
      source: undefined,
      paused: waiting.some((row) => row.paused === undefined) ? undefined : first.paused,
      version: first.version + 1,
    });
    for (const { _id } of rest) await ctx.db.delete("queuedMessages", _id);
    return null;
  },
});
