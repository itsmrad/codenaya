"use client";

import dynamic from "next/dynamic";
import { useConvexAuth } from "convex/react";

// Loaded after sign-in, so signed-out pages don't pay for it.
const NeedsYou = dynamic(() => import("./needs-you"), { ssr: false });

export const NeedsYouGate = () => (useConvexAuth().isAuthenticated ? <NeedsYou /> : null);
