"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { GitBranchIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

// Stays out of the project page until it is opened.
const GitToolsDialog = dynamic(() => import("./git-tools-dialog").then((mod) => mod.GitToolsDialog), { ssr: false });

/** Opens the files not pushed yet, the branches and the commits of the linked repository. */
export const GitToolsButton = ({ projectId, sync, disabled }: {
  projectId: Id<"projects">;
  sync: NonNullable<Doc<"projects">["githubSync"]>;
  /** An agent or a sync is changing the files. */
  disabled: boolean;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <GitBranchIcon aria-hidden="true" className="size-3.5" />Files, branches, commits
      </Button>
      {open && <GitToolsDialog projectId={projectId} sync={sync} disabled={disabled} onClose={() => setOpen(false)} />}
    </>
  );
};
