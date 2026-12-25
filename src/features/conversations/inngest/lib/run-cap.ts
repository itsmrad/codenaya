import { type RunSource } from "@/features/billing/credits";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

/**
 * The project's own limit in credits for one run (`projects.runCreditLimit`),
 * held against the run's ledger rows, so a swarm's helpers count too. No limit
 * without one, and on the user's own key or a promo model, which cost no credits.
 * Checked after each model call, so a run stops a little over it.
 */
export const createRunCap = ({ internalKey, messageId, source, limit: wanted }: {
  internalKey: string;
  messageId: Id<"messages">;
  source: RunSource;
  limit: number | undefined;
}) => {
  const limit = source === "platform" ? wanted : undefined;
  const reached = `This run stopped because it reached this project's limit for one run (credits: ${limit?.toLocaleString("en-US")}).`;
  let spent = 0;
  return {
    limit,
    /** What the whole run has used so far. Call it inside a durable step and hand the step's result to `note`. */
    read: async () => {
      if (limit === undefined) return undefined;
      try {
        return await convex.query(api.credits.runCreditsForServer, { internalKey, messageId });
      } catch (error) {
        // The next call reads it again.
        console.error("[credits] failed to read the run's credits", error);
        return undefined;
      }
    },
    /** Nothing from a step that ran before there was a limit. */
    note: (credits: number | null | undefined) => {
      spent = Math.max(spent, credits ?? 0);
    },
    /** `own`: the caller's own credits, which hold while the ledger can't be read. */
    reached: (own = 0) => limit !== undefined && Math.max(spent, own) >= limit,
    texts: {
      note: `${reached} Summarize the work completed and anything left unfinished. Do not call tools.`,
      reply: `${reached} Files it already changed are kept. Continue starts a new run with the same limit. You can change the limit under Skills in the project bar.`,
    },
  };
};

export type RunCap = ReturnType<typeof createRunCap>;
