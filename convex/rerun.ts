import { v, type Infer } from "convex/values";

import { GOAL_STOPS } from "../src/features/conversations/goal";
import { MAX_LEAD_CHATS } from "../src/features/conversations/lead-chat";
import { MAX_REPLACED_BYTES, MAX_REPLACED_MESSAGES } from "../src/features/conversations/rerun";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { activeGoal, stopGoal } from "./chatGoals";
import { restoreWithUndo } from "./checkpoints";

/**
 * Running an earlier request again: the new request takes the place of the old
 * one. The replaced messages stay stored, hidden from the chat and the agent.
 * `messageQueue.send` calls both functions in the transaction that starts the run.
 */

/** Why a lead's task no longer starts by itself, as shown. */
const LEAD_REPLACED = "You ran the lead's request again.";

/** Open waits looked through, newest first. The replaced replies are the chat's newest too. */
const MAX_WAITS_READ = 100;

/** What the user saw when they asked for it. Strings, because they come from a request body. */
export const replaceValidator = v.object({
  /** The user's request to replace, with everything after it. */
  messageId: v.string(),
  /** The checkpoint from before its run. Null: it has none any more, so the files stay. */
  checkpointId: v.union(v.string(), v.null()),
  /** The newest message of the chat. */
  lastSeenId: v.string(),
});

export interface Replaced {
  /** The request and everything after it, oldest first. */
  rows: Doc<"messages">[];
  checkpoint: Doc<"checkpoints"> | null;
}

/** What `replace` takes back, or why it can't: the chat is no longer what the user saw, or it is too much. */
export async function findReplaced(
  ctx: MutationCtx,
  conversation: Doc<"conversations">,
  replace: Infer<typeof replaceValidator>,
): Promise<Replaced | "changed" | "tooFar"> {
  const id = ctx.db.normalizeId("messages", replace.messageId);
  const request = id && (await ctx.db.get("messages", id));
  if (
    !request || conversation.botId || request.conversationId !== conversation._id ||
    request.role !== "user" || request.steeredInto || request.aside || request.replacedAt !== undefined
  ) {
    return "changed";
  }

  const rows: Doc<"messages">[] = [];
  let bytes = 0;
  for await (const row of ctx.db
    .query("messages")
    .withIndex("by_conversationId_and_replacedAt", (q) =>
      q.eq("conversationId", conversation._id).eq("replacedAt", undefined).gte("_creationTime", request._creationTime))) {
    bytes += new TextEncoder().encode(JSON.stringify(row)).byteLength;
    if (rows.length === MAX_REPLACED_MESSAGES || bytes > MAX_REPLACED_BYTES) return "tooFar";
    rows.push(row);
  }
  if (rows.at(-1)?._id !== replace.lastSeenId) return "changed";

  const reply = rows.find(({ role }) => role === "assistant");
  const checkpoint = reply
    ? await ctx.db.query("checkpoints").withIndex("by_message", (q) => q.eq("messageId", reply._id)).first()
    : null;
  return (checkpoint?._id ?? null) === replace.checkpointId ? { rows, checkpoint } : "changed";
}

/** Puts the files back as they were before the request, with an undo point, hides the messages, and ends what they left going. */
export async function replaceMessages(ctx: MutationCtx, conversation: Doc<"conversations">, { rows, checkpoint }: Replaced) {
  if (checkpoint) {
    await restoreWithUndo(ctx, checkpoint, "Before running again");
    // The project's first build was undone, so the next run is that again.
    if (rows.some(({ firstBuild }) => firstBuild)) {
      await ctx.db.patch("projects", conversation.projectId, { firstBuildPending: true });
    }
  }
  const replacedAt = Date.now();
  for (const { _id } of rows) await ctx.db.patch("messages", _id, { replacedAt });
  // Else its waiting round would go on with work that was just taken back.
  const goal = await activeGoal(ctx, conversation.projectId);
  if (goal && rows.some(({ goalId }) => goalId === goal._id)) await stopGoal(ctx, goal._id, GOAL_STOPS.replaced);
  // Nobody sees any more what these replies promised to tell, and the new run may promise it again.
  const replacedIds = new Set(rows.map(({ _id }) => _id));
  const waits = await ctx.db
    .query("chatWaits")
    .withIndex("by_conversationId_and_closed", (q) => q.eq("conversationId", conversation._id).eq("closed", undefined))
    .order("desc")
    .take(MAX_WAITS_READ);
  for (const { _id, messageId, status } of waits) {
    if (!replacedIds.has(messageId)) continue;
    await ctx.db.patch("chatWaits", _id, { closed: true, ...(status === "waiting" ? { status: "stopped" as const } : {}) });
  }
  // The chats these replies started may be planned again: those that still wait are the user's to send or remove.
  const started = conversation.lead ? await ctx.db
    .query("conversations")
    .withIndex("by_startedBy", (q) => q.eq("startedBy", conversation._id))
    .take(MAX_LEAD_CHATS) : [];
  for (const { _id, startedByReply } of started) {
    if (!startedByReply || !replacedIds.has(startedByReply)) continue;
    const task = await ctx.db
      .query("queuedMessages")
      .withIndex("by_conversationId_and_position", (q) => q.eq("conversationId", _id))
      .first();
    if (task?.leadId && task.paused === undefined) await ctx.db.patch("queuedMessages", task._id, { paused: LEAD_REPLACED });
  }
  // The agent's memory was cleared after this request: that is taken back too.
  if (conversation.contextStartsAt !== undefined && conversation.contextStartsAt > rows[0]._creationTime) {
    await ctx.db.patch("conversations", conversation._id, { contextStartsAt: undefined });
  }
}
