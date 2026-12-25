import { useEffect, useState } from "react";

import { useOpenedOnce } from "./use-opened-once";

/** The page's first rush: a preview that starts, the chat, the files. */
const FIRST_RUSH_MS = 3_000;

/** True once `wanted` was, or once the page's first rush is over and the browser has a quiet moment. Stays true. */
export const useWantedOrIdle = (wanted: boolean) => {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let request: number | undefined;
    const timer = window.setTimeout(() => {
      // Safari has no requestIdleCallback: there the timer is all.
      if (window.requestIdleCallback) request = window.requestIdleCallback(() => setIdle(true));
      else setIdle(true);
    }, FIRST_RUSH_MS);
    return () => {
      window.clearTimeout(timer);
      if (request !== undefined) window.cancelIdleCallback(request);
    };
  }, []);
  return useOpenedOnce(wanted || idle);
};
