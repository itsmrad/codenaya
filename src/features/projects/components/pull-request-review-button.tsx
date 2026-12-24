"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { GitPullRequestIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Id } from "../../../../convex/_generated/dataModel";

// Stays out of the project page until it is opened.
const PullRequestReviewDialog = dynamic(
  () => import("./pull-request-review-dialog").then((mod) => mod.PullRequestReviewDialog),
  { ssr: false },
);

/** Opens a pull request of the linked repository: `number`, or the one last changed there. */
export const PullRequestReviewButton = ({ projectId, number, className }: {
  projectId: Id<"projects">;
  number?: number;
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" className={className} onClick={() => setOpen(true)}>
        <GitPullRequestIcon aria-hidden="true" className="size-3.5" />
        {number ? `Review pull request #${number}` : "Pull requests"}
      </Button>
      {open && <PullRequestReviewDialog projectId={projectId} number={number} onClose={() => setOpen(false)} />}
    </>
  );
};
