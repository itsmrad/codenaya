"use client";

import dynamic from "next/dynamic";

// The root 404 is part of every page's tree, so its navbar and prompt box would load on every page.
// Still rendered on the server: a real 404 arrives as full HTML.
export const SiteNotFound = dynamic(() => import("./site-not-found-impl").then((mod) => mod.SiteNotFound));
