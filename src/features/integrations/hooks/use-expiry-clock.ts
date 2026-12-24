import { useEffect, useState } from "react";

/**
 * The client's clock, ticking each second while something can expire. A query
 * isn't rerun as time passes, so this is what withdraws a lapsed approval.
 */
export const useExpiryClock = (active: boolean) => {
  // Lazy initialiser, not an effect: seeding state during render keeps the
  // first paint's countdown correct without tripping set-state-in-effect.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  return now;
};
