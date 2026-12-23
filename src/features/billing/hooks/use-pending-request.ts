import { useEffect, useState } from "react";

/**
 * Whether a request that may leave for a hosted page is under way. Back from
 * there, the browser can restore this page as it was left, so that clears it.
 */
export const usePendingRequest = () => {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
  return [pending, setPending] as const;
};
