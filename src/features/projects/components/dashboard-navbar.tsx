"use client";

import { useState, useSyncExternalStore } from "react";
import { useAuth } from "@clerk/nextjs";

import { AppNavbar } from "@/components/app-navbar";

const noopSubscribe = () => () => {};

/**
 * The dashboard's header, up before the session is known. src/proxy.ts answers a page load of `/` with
 * this page only when somebody is signed in. A link to `/` skips that check, so there the header waits
 * for Clerk. The landing page, marked with `data-landing`, has a header of its own.
 */
export const DashboardNavbar = () => {
  const { isSignedIn } = useAuth();
  const hydrating = useSyncExternalStore(noopSubscribe, () => false, () => true);
  const [isPageLoad] = useState(hydrating);
  if (!(isSignedIn ?? isPageLoad)) return null;

  return (
    <div className="contents has-[~[data-landing]]:hidden">
      <AppNavbar plain />
    </div>
  );
};
