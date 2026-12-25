"use client";

import { createContext, type ReactNode, useContext } from "react";

import { useBillingSummary } from "../hooks/use-billing-summary";

const FreeLimitedContext = createContext(false);
const BillingOnContext = createContext(false);

/** Whether the pickers offer only what Free may run. False until the user is known to be on Free. */
export const useFreeLimited = () => useContext(FreeLimitedContext);

/** Whether plans and credits can be bought on the billing page: the server's rollout switch. */
export const useBillingOn = () => useContext(BillingOnContext);

/**
 * Tells the pickers inside it what the user's plan allows, as the server does
 * with `planCatalog`. `restrictFree` is the server's rollout switch. Needs a
 * signed-in user. While the summary loads (also for a moment at a reset) the
 * plan is unknown, so nothing is restricted: the server checks every send.
 */
export const PlanLimitsProvider = ({ restrictFree, children }: { restrictFree: boolean; children: ReactNode }) => {
  const summary = useBillingSummary(restrictFree);
  return (
    <FreeLimitedContext.Provider value={restrictFree && summary?.plan === "free"}>
      <BillingOnContext.Provider value={restrictFree}>{children}</BillingOnContext.Provider>
    </FreeLimitedContext.Provider>
  );
};
