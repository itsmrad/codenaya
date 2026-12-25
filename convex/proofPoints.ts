import { v } from "convex/values";

import { mutation } from "./_generated/server";
import { validateInternalKey } from "./internalKey";
import { clampProofTexts } from "../src/features/conversations/proof-points";

/** Puts what the run has to prove (#348) on its reply. Only while it runs, so a late write can't change a stopped or replaced one. */
export const start = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), texts: v.array(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, messageId, texts }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (message?.role !== "assistant" || message.status !== "processing" || message.replacedAt !== undefined) return false;
    await ctx.db.patch("messages", messageId, {
      proofPoints: clampProofTexts(texts).map((text) => ({ text, status: "unchecked" as const })),
    });
    return true;
  },
});
