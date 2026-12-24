import { v } from "convex/values";

import { turnHeartbeat } from "../src/features/conversations/agent-steps";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, type QueryCtx, internalMutation, mutation, query } from "./_generated/server";
import { verifyAuth } from "./auth";
import { validateInternalKey } from "./internalKey";
import { readLiveText, recordProgress, replaceLiveText } from "./messageSteps";
import { getOwnedProject } from "./projects";

/** Most characters a live row holds. The writer sends less: only the end of a long text. */
export const MAX_LIVE_TEXT = 32_000;

const nextStep = v.union(v.literal("continue"), v.literal("stop"));

type Attempt = Pick<Doc<"runText">, "turn" | "attempt">;
/** Above 0 when `a` is a later turn or attempt than `b`. */
const compareAttempts = (a: Attempt, b: Attempt) => a.turn - b.turn || a.attempt - b.attempt;

/** The reply an attempt writes, or null once it ended or a newer turn or attempt began. */
export async function readCurrentReply(ctx: QueryCtx, { messageId, ...attempt }: Attempt & { messageId: Id<"messages"> }) {
  const message = await ctx.db.get("messages", messageId);
  if (message?.status !== "processing") return null;
  const row = await readLiveText(ctx, messageId);
  return row && compareAttempts(attempt, row) < 0 ? null : message;
}

async function writeText(
  ctx: MutationCtx,
  { messageId, turn, attempt, start, text }: Attempt & Pick<Doc<"runText">, "messageId" | "start" | "text">,
): Promise<"continue" | "stop"> {
  if (text.length > MAX_LIVE_TEXT) throw new Error("Live text is too long");
  const message = await ctx.db.get("messages", messageId);
  if (message?.status !== "processing") return "stop";

  const row = await readLiveText(ctx, messageId);
  const newer = row ? compareAttempts({ turn, attempt }, row) : 1;
  if (newer < 0) return "stop";
  if (row && newer === 0) {
    // A call after an idle flush can carry less text.
    if (start + text.length > row.start + row.text.length) {
      await ctx.db.patch("runText", row._id, { start, text, updatedAt: Date.now() });
    }
    return "continue";
  }
  await replaceLiveText(ctx, message, row, { turn, attempt, start, text });
  return "continue";
}

/**
 * Stores the text of a running reply's current turn, already cleaned for the
 * chat. "stop" means nobody will read more of it: the reply ended, or a newer
 * turn or attempt is writing. An attempt's first call may carry no text, so a
 * retry clears what the attempt before it left. `endRun` deletes the row.
 */
export const write = internalMutation({
  args: {
    messageId: v.id("messages"),
    turn: v.number(),
    attempt: v.number(),
    /** How many characters of the turn's text come before `text`. */
    start: v.number(),
    text: v.string(),
  },
  returns: nextStep,
  handler: writeText,
});

/** For a run that makes an attempt's model call itself: the attempt before it loses its text, and its relay stops. */
export const clear = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), turn: v.number(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { internalKey, ...attempt }) => {
    validateInternalKey(internalKey);
    await writeText(ctx, { ...attempt, start: 0, text: "" });
    return null;
  },
});

/**
 * Shows that a reply is alive while its model turn runs, as the run itself does
 * when a turn starts. "stop" as in `write`, for a turn that sends no text.
 */
export const heartbeat = internalMutation({
  args: { messageId: v.id("messages"), turn: v.number(), attempt: v.number() },
  returns: nextStep,
  handler: async (ctx, attempt) => {
    const message = await readCurrentReply(ctx, attempt);
    if (!message) return "stop";
    await recordProgress(ctx, message, [turnHeartbeat(Date.now())]);
    return "continue";
  },
});

/**
 * A running reply's live text, or null when there is none. It reads only its
 * own table, so a step doesn't re-send the text, and text doesn't re-send the
 * steps (`conversations.getActiveRun`).
 */
export const get = query({
  args: { projectId: v.id("projects"), messageId: v.id("messages") },
  returns: v.union(
    v.object({
      messageId: v.id("messages"),
      turn: v.number(),
      attempt: v.number(),
      start: v.number(),
      text: v.string(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const identity = await verifyAuth(ctx);
    await getOwnedProject(ctx, args.projectId, identity.subject);

    const row = await readLiveText(ctx, args.messageId);
    // The caller owns this project, not every reply it can name.
    if (row?.projectId !== args.projectId) return null;
    return { messageId: row.messageId, turn: row.turn, attempt: row.attempt, start: row.start, text: row.text };
  },
});
