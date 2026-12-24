"use client";

import { useSyncExternalStore } from "react";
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

/**
 * Says the page has stopped updating, once that has lasted longer than a blip.
 * `globals.css` hides it while a running reply on screen says so itself.
 */
export const ConnectionNotice = () => {
  const { isSignedIn } = useAuth();
  const convex = useConvex();
  const lost = useReconnecting(Boolean(isSignedIn));
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  // A first connection still being made is loading, not a lost connection.
  const shown = lost && (!online || convex.connectionState().hasEverConnected);
  const Icon = online ? LoaderIcon : CloudOffIcon;

  return (
    // Always mounted, so screen readers hear the text arrive. At the top, clear of the chat box.
    <div
      data-connection-notice
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-2 z-[60] flex justify-center px-4"
    >
      {shown && (
        <p className="flex items-center gap-2 rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-float animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <Icon
            aria-hidden="true"
            className={online ? "size-3.5 animate-spin motion-reduce:animate-none" : "size-3.5"}
          />
          {online ? "Reconnecting to Codenaya…" : "You’re offline"}
        </p>
      )}
    </div>
  );
};
