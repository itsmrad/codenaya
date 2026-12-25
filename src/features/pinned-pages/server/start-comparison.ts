import type { GetStepTools } from "inngest";

import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";
import { PINNED_PAGE_RATE_LIMIT, checkRateLimit } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { COMPARISON_FAILED, pinnedPagesEnabled } from "../pinned-pages";

/**
 * Has the pinned pages compared after a run whose build passed (#349). A job of
 * its own does it, so the run is over by then and nothing here can change how
 * it ended. Never throws; without the switch it does not even read.
 */
export const startComparison = async (
  { internalKey, messageId, step }: { internalKey: string; messageId: Id<"messages">; step: GetStepTools<typeof inngest> },
) => {
  if (!pinnedPagesEnabled()) return;
  await step.run("compare-pinned-pages", async () => {
    const giveUp = (note: string) => convex.mutation(api.pinnedPages.finishComparison, { internalKey, messageId, note, pages: [] });
    try {
      const userId = await convex.mutation(api.pinnedPages.startComparison, { internalKey, messageId });
      if (!userId) return;
      const { limit, allowed } = { ...PINNED_PAGE_RATE_LIMIT, ...checkRateLimit(userId, PINNED_PAGE_RATE_LIMIT) };
      if (!allowed) return void (await giveUp(`Pictures were taken ${limit} times in the last hour, which is the limit.`));
      await inngest.send({ name: "pinned-page/compare", data: { messageId, userId } });
    } catch (error) {
      console.error("[pinned-pages] could not start a comparison", errorLabel(error));
      await giveUp(COMPARISON_FAILED).catch(() => {});
    }
  }).catch(() => {});
};
