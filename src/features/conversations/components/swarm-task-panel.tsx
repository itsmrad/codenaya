"use client";

import { useState } from "react";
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
import { cn } from "@/lib/utils";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { useStopAgentTask } from "../hooks/use-agent-tasks";
import { useChatSendBlock, useQueueChatMessage } from "../hooks/use-queue-chat-message";
import { MAX_CORRECTION_CHARS, repeatTaskMessage } from "../repeat-task";
import { useChatStore } from "../store/use-chat-store";
import { FileChip } from "./agent-run";

type HelperTask = Pick<Doc<"agentTasks">, "_id" | "role" | "title" | "brief" | "ownedPaths" | "status" | "stoppedByUser">;

/** An owned path can be a folder, which the editor can't open. */
const isFilePath = (path: string) => /\.[^/]+$/.test(path);

/** The task a helper was given and the files it owned, in its opened board row. */
export const SwarmTaskBrief = ({ task, onOpenFile }: { task: HelperTask; onOpenFile?: (path: string) => void }) => {
  const [expanded, setExpanded] = useState(false);
  // About three lines in a narrow chat.
  const long = task.brief.length > 120 || task.brief.split("\n").length > 3;
  return (
    <div className="space-y-2 pr-2 pl-10 text-xs text-muted-foreground">
      <div>
        <p className="font-medium text-foreground">Its task</p>
        <p className={cn("mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]", long && !expanded && "line-clamp-3")}>{task.brief}</p>
        {long && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="mt-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-9"
          >
            {expanded ? "Show less" : "Show the whole task"}
          </button>
        )}
      </div>
      <div>
        <p className="font-medium text-foreground">Its files</p>
        <div className="mt-1 flex min-w-0 flex-wrap gap-1">
          {task.ownedPaths.map((path) => (
            <FileChip key={path} path={path} full onOpen={isFilePath(path) ? onOpenFile : undefined} />
          ))}
        </div>
      </div>
    </div>
  );
};

const StopTask = ({ task }: { task: HelperTask }) => {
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
    <>
      <Button type="button" size="sm" variant="outline" disabled={stopping} onClick={() => void stop()}>
        <SquareIcon aria-hidden className="size-3.5" />
        {stopping ? "Stopping…" : "Stop this helper"}
      </Button>
      <p className="min-w-0 text-xs text-muted-foreground">
        {task.role === "sub-orchestrator" ? "Its workers stop too. " : ""}The step it is on still finishes.
      </p>
    </>
  );
};

const RepeatTask = ({ task, message }: { task: HelperTask; message: Doc<"messages"> }) => {
  const [open, setOpen] = useState(false);
  const [change, setChange] = useState("");
  const queueChatMessage = useQueueChatMessage();
  const selectConversation = useChatStore((state) => state.selectConversation);
  const sending = useChatSendBlock(message.projectId) !== null;

  const send = () => {
    // The Agent board can show a run of another chat than the open one, and the open one sends.
    selectConversation(message.projectId, message.conversationId);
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
      <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => setOpen(true)}>
        <RotateCcwIcon aria-hidden className="size-3.5" />
        Repeat or correct
      </Button>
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
export const SwarmTaskActions = ({ task, message }: { task: HelperTask; message: Doc<"messages"> }) => {
  const live = message.status === "processing";
  const unfinished = task.status === "queued" || task.status === "running";
  if (live && !unfinished) {
    return task.stoppedByUser ? (
      <p className="pr-2 pl-10 text-xs text-muted-foreground">
        The step it is on still finishes. You can repeat this part when the run is over.
      </p>
    ) : null;
  }
  return (
    <div role="group" aria-label={`Actions for ${task.title}`} className="flex flex-wrap items-center gap-2 pt-1 pr-2 pl-10">
      {live ? <StopTask task={task} /> : <RepeatTask task={task} message={message} />}
    </div>
  );
};
