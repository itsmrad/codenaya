"use client";

import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { RotateCcwIcon, SquareIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { useStopAgentTask } from "../hooks/use-agent-tasks";
import { useChatSendBlock, useQueueChatMessage } from "../hooks/use-queue-chat-message";
import { MAX_CORRECTION_CHARS, repeatTaskMessage } from "../repeat-task";
import type { SwarmTask } from "../swarm-status";

/** The bar at the end of a helper's window, in the place and the look of the message box. */
const ActionBar = ({ label, text, children }: { label?: string; text: string; children?: ReactNode }) => (
  <div role={label ? "group" : undefined} aria-label={label} className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border bg-card px-4 py-3.5">
    <p className="min-w-0 flex-1 basis-36 text-sm text-muted-foreground">{text}</p>
    {children}
  </div>
);
const ACTION = "max-md:h-11 pointer-coarse:h-11";

const StopTask = ({ task }: { task: SwarmTask }) => {
  const stopTask = useStopAgentTask();
  const [stopping, setStopping] = useState(false);
  const stop = async () => {
    setStopping(true);
    try {
      await stopTask({ agentTaskId: task._id });
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to stop this helper"));
    } finally {
      setStopping(false);
    }
  };
  return (
    <ActionBar
      label={`Actions for ${task.title}`}
      text={`If you stop it, its current step still finishes.${task.role === "sub-orchestrator" ? " Its workers stop too." : ""}`}
    >
      <Button type="button" size="sm" variant="outline" className={ACTION} disabled={stopping} onClick={() => void stop()}>
        <SquareIcon aria-hidden className="size-3.5" />
        {stopping ? "Stopping…" : "Stop this helper"}
      </Button>
    </ActionBar>
  );
};

const RepeatTask = ({ task, message }: { task: SwarmTask; message: Doc<"messages"> }) => {
  const [open, setOpen] = useState(false);
  const [change, setChange] = useState("");
  const queueChatMessage = useQueueChatMessage();
  const sending = useChatSendBlock(message.projectId) !== null;

  const send = () => {
    queueChatMessage({
      projectId: message.projectId,
      text: repeatTaskMessage(task, change),
      // Kept until then, so a refused message can be sent again.
      onSent: () => setChange(""),
    });
    toast.success("Asked the agent to work on this part");
    setOpen(false);
  };

  return (
    <>
      <ActionBar label={`Actions for ${task.title}`} text="Do this part again, or say what should change.">
        <Button type="button" size="sm" variant="outline" className={ACTION} disabled={sending} onClick={() => setOpen(true)}>
          <RotateCcwIcon aria-hidden className="size-3.5" />
          Repeat or correct
        </Button>
      </ActionBar>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Repeat or correct this part</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              Sends a Build message for “{task.title}” in this chat. It uses credits like any other message.
            </DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-2 text-sm font-medium">
            What should change?
            <Textarea
              value={change}
              maxLength={MAX_CORRECTION_CHARS}
              onChange={(event) => setChange(event.target.value)}
              placeholder="Leave this empty to repeat the part as it was."
              className="max-h-60 min-h-24 font-normal"
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" disabled={sending} onClick={send}>
              {change.trim() ? "Send correction" : "Repeat this part"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

/** What the user can do with one helper: stop it during the run, repeat or correct its part afterwards. */
export const SwarmTaskActions = ({ task, message }: { task: SwarmTask; message: Doc<"messages"> }) => {
  if (message.status !== "processing") return <RepeatTask task={task} message={message} />;
  if (task.status === "queued" || task.status === "running") return <StopTask task={task} />;
  return (
    <ActionBar
      text={`${task.stoppedByUser ? "Its current step still finishes. " : ""}You can repeat or correct this part when the whole run is over.`}
    />
  );
};
