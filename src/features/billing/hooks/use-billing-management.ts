import { useState } from "react";
import { useQuery } from "convex/react";

import { useNow } from "@/hooks/use-now";

import { api } from "../../../../convex/_generated/api";

const CLOCK_MS = 60_000;

/**
 * The signed-in user's subscription controls, live; undefined while loading.
 * The query keeps the clock the page opened with, since a new argument would
 * reload it. Time alone changes one thing, applied here: the date passes.
 */
export const useBillingManagement = () => {
  const now = useNow(true, CLOCK_MS);
  const [openedAt] = useState(now);
  const state = useQuery(api.billingLifecycle.mine, { now: openedAt });
  if (!state || state.dateMs === null || now < state.dateMs) return state;
  return { ...state, renewal: "none" as const, dateMs: null, canResume: false };
};
