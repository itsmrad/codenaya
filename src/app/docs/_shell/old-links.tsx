"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { OLD_DOCS_HASHES } from "./old-hashes";

/** /docs was one page with anchors. The server never sees a hash, so the browser sends old links on. */
export const OldLinks = () => {
  const router = useRouter();

  useEffect(() => {
    const target = OLD_DOCS_HASHES[window.location.hash.slice(1)];
    if (target) router.replace(target);
  }, [router]);

  return null;
};
