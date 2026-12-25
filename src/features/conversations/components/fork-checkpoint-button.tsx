"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { GitForkIcon } from "lucide-react";
import { toast } from "sonner";

import { MessageAction } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { confirmLeaveEditor } from "@/features/editor/hooks/use-editor-leave-guard";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Id } from "../../../../convex/_generated/dataModel";

import { useForkFromCheckpoint } from "../hooks/use-checkpoints";

/** Shared by history and the run action row; a fork is safe during an active run. */
export const ForkCheckpointButton = ({
  checkpointId,
  iconClassName,
}: {
  checkpointId: Id<"checkpoints">;
  /** Shows the icon alone, styled with this, among a reply's actions. */
  iconClassName?: string;
}) => {
  const fork = useForkFromCheckpoint();
  const router = useRouter();
  const pending = useRef(false);
  const [isPending, setIsPending] = useState(false);
  const handleFork = async () => {
    if (pending.current) return;
    pending.current = true;
    setIsPending(true);
    try {
      const projectId = await fork({ checkpointId });
      const open = () => {
        const href = `/projects/${projectId}`;
        if (confirmLeaveEditor(href)) router.push(href);
      };
      toast.success("Project forked", { action: { label: "Open fork", onClick: open } });
      open();
    } catch (error) {
      toast.error(convexErrorMessage(error, "Couldn't fork this checkpoint"));
    } finally {
      pending.current = false;
      setIsPending(false);
    }
  };
  const label = isPending ? "Forking…" : "Fork from here";
  return iconClassName ? (
    <MessageAction label={label} tooltip={label} disabled={isPending} onClick={handleFork} className={iconClassName}>
      <GitForkIcon className="size-4" />
    </MessageAction>
  ) : (
    <Button size="sm" variant="outline" disabled={isPending} onClick={handleFork}>
      <GitForkIcon className="size-3.5" />
      {label}
    </Button>
  );
};
