import { v } from "convex/values";

import { internalMutation, query } from "./_generated/server";
import { verifyAuth } from "./auth";
import { readLiveText } from "./messageSteps";
import { getOwnedProject } from "./projects";

/** Most characters a live row holds. The writer sends less: only the end of a long text. */
export const MAX_LIVE_TEXT = 32_000;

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
  returns: v.union(v.literal("continue"), v.literal("stop")),
  handler: async (ctx, { messageId, turn, attempt, start, text }) => {
    if (text.length > MAX_LIVE_TEXT) throw new Error("Live text is too long");
    const message = await ctx.db.get("messages", messageId);
    if (message?.status !== "processing") return "stop";

    const row = await readLiveText(ctx, messageId);
    const newer = row ? turn - row.turn || attempt - row.attempt : 1;
    if (newer < 0) return "stop";
    const updatedAt = Date.now();
    if (row && newer === 0) {
      // A call after an idle flush can carry less text.
      if (start + text.length > row.start + row.text.length) {
        await ctx.db.patch("runText", row._id, { start, text, updatedAt });
      }
      return "continue";
    }
    // A new row, so its creation time is when this attempt began (see `endRun`).
    if (row) await ctx.db.delete("runText", row._id);
    await ctx.db.insert("runText", { messageId, projectId: message.projectId, turn, attempt, start, text, updatedAt });
    return "continue";
  },
});

/**
 * The running reply's live text, or null when there is none. It reads only its
 * own table, so a step doesn't re-send the text, and text doesn't re-send the
 * steps (`conversations.getActiveRun`).
 */
export const get = query({
  args: { projectId: v.id("projects") },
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

    const row = await ctx.db
      .query("runText")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .first();
    return row && { messageId: row.messageId, turn: row.turn, attempt: row.attempt, start: row.start, text: row.text };
  },
});
