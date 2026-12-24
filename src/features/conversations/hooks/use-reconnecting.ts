import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useConvex } from "convex/react";

/** A short blip (a laptop waking, a network switch) isn't worth a word. As in the phone app's connection banner. */
const GRACE_MS = 3_000;

/**
 * True while `active` and Convex has been out of reach for more than a moment.
 * The browser's own offline signal counts too: the client needs up to a minute
 * of silence to notice. Not `useConvexConnectionState`, which re-renders on
 * every request the page makes.
 */
export const useReconnecting = (active: boolean) => {
  const convex = useConvex();
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!active) return () => {};
      const unsubscribe = convex.subscribeToConnectionState(onChange);
      window.addEventListener("online", onChange);
      window.addEventListener("offline", onChange);
      return () => {
        unsubscribe();
        window.removeEventListener("online", onChange);
        window.removeEventListener("offline", onChange);
      };
    },
    [active, convex],
  );
  const connected = useSyncExternalStore(
    subscribe,
    () => !active || (navigator.onLine && convex.connectionState().isWebSocketConnected),
    () => true,
  );
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setLost(true), GRACE_MS);
    return () => {
      clearTimeout(timer);
      setLost(false);
    };
  }, [connected]);
  return lost && !connected;
};
