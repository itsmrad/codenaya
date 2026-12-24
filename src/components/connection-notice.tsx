"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useAuth } from "@clerk/nextjs";
import { useConvex } from "convex/react";
import { CloudOffIcon, LoaderIcon } from "lucide-react";

import { useReconnecting } from "@/features/conversations/hooks/use-reconnecting";

const subscribeOnline = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};

/** A first connection slower than this, counted from the start, is worth a word too. */
const FIRST_CONNECT_MS = 12_000;

/**
 * Whether a running reply's header row, which says "Reconnecting…" itself, can be seen:
 * not scrolled off, in a closed panel, on another phone tab or on a page you have left.
 */
const runSaysSo = () =>
  Array.from(document.querySelectorAll('[data-run-status="running"] > :first-child')).some((header) => {
    const { left, top, width, height } = header.getBoundingClientRect();
    return header.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
// No one event covers scrolling, tabs and panels, so look again twice a second.
const watchRun = (onChange: () => void) => {
  const timer = setInterval(onChange, 500);
  return () => clearInterval(timer);
};
const watchNothing = () => () => {};

/** Says the page has stopped updating, once that has lasted longer than a blip. */
export const ConnectionNotice = () => {
  const { isSignedIn } = useAuth();
  const convex = useConvex();
  const lost = useReconnecting(Boolean(isSignedIn));
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const { hasEverConnected } = convex.connectionState();
  // A first connection still being made is loading, until it has taken far too long.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!lost) return;
    // `lost` already took the hook's 3 seconds.
    const timer = setTimeout(() => setSlow(true), FIRST_CONNECT_MS - 3_000);
    return () => clearTimeout(timer);
  }, [lost]);
  const due = lost && (!online || hasEverConnected || slow);
  const said = useSyncExternalStore(due ? watchRun : watchNothing, () => due && runSaysSo(), () => false);
  const Icon = online ? LoaderIcon : CloudOffIcon;

  return (
    // Always mounted, so screen readers hear the text arrive. Below the header row, clear of the chat box.
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-14 z-[60] flex justify-center px-4"
    >
      {due && !said && (
        <p className="flex items-center gap-2 rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-float animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <Icon
            aria-hidden="true"
            className={online ? "size-3.5 animate-spin motion-reduce:animate-none" : "size-3.5"}
          />
          {!online
            ? "You’re offline"
            : hasEverConnected
              ? "Reconnecting to Codenaya…"
              : "Can’t reach Codenaya"}
        </p>
      )}
    </div>
  );
};
