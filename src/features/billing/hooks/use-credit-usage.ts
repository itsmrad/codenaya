import { usageView } from "../usage";
import { useBillingSummary } from "./use-billing-summary";

/** What the signed-in user has left, live across resets (#552). Undefined while loading. */
export const useCreditUsage = () => {
  const summary = useBillingSummary();
  return summary && usageView(summary);
};
