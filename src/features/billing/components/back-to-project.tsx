"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

import { projectPathForBilling } from "../return-to-project";

const subscribe = () => () => {};

/** After checkout: the way back to the project the user came from, which opens on the chat it had open. */
export const BackToProject = () => {
  // The server can't read the tab's storage.
  const path = useSyncExternalStore(subscribe, projectPathForBilling, () => null);
  if (!path) return null;
  return (
    <Button asChild size="sm" className="self-start max-md:h-11 pointer-coarse:h-11">
      <Link href={path}>Back to your project</Link>
    </Button>
  );
};
