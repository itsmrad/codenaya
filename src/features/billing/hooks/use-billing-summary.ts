import { useEffect, useState } from "react";
import { useQuery } from "convex/react";

import { api } from "../../../../convex/_generated/api";

/** The longest wait between clock checks, so a laptop waking from sleep catches up. */
const CHECK_MS = 60_000;

/**
 * The signed-in user's billing summary, live; undefined while loading. `now`
 * is a query argument (a query can't read the clock) and a new one reloads the
 * summary, so it moves only once the summary itself says time changes it.
 */
export const useBillingSummary = (active = true) => {
  const [now, setNow] = useState(() => Date.now());
  const summary = useQuery(api.billingSummary.mine, active ? { now } : "skip");
  const refreshAt =
    summary && Math.min(summary.dayResetsAt, summary.monthResetsAt, summary.nextChangeAt ?? Infinity);

  useEffect(() => {
    if (refreshAt === undefined) return;
    // Already past when a payment settles a period that started after `now`: refresh at once.
    const wait = Math.min(CHECK_MS, Math.max(1, refreshAt - Date.now()));
    const timer = setInterval(() => {
      if (Date.now() >= refreshAt) setNow(Date.now());
    }, wait);
    return () => clearInterval(timer);
  }, [refreshAt]);

  return summary;
};
