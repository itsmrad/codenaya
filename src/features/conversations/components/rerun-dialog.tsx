"use client";

import { useState } from "react";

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
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { splitAttached } from "../attached-documents";
import type { Rerun } from "../rerun";
import { AgentModelSelect } from "./agent-model-select";
import { AttachedNames } from "./attached-names";
import { RestorePlan } from "./checkpoint-dialogs";

interface RerunDialogProps {
  /** Null while closed, and once the request is no longer in the chat. */
  rerun: Rerun | null;
  /** The model the prompt box has, to start from. */
  model: AgentModelChoice;
  /** Something runs in the project, so nothing can be put back now. */
  busy: boolean;
  onClose: () => void;
  /** False when nothing was sent: the dialog stays, with the text. */
  onRun: (rerun: Rerun, text: string, model: AgentModelChoice) => Promise<boolean>;
}

/** Runs an earlier request again, edited or with another model, after showing what goes back. */
export const RerunDialog = ({ rerun, onClose, ...props }: RerunDialogProps) => (
  <Dialog open={rerun !== null} onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      {rerun && <RerunForm key={rerun.replace.messageId} rerun={rerun} onClose={onClose} {...props} />}
    </DialogContent>
  </Dialog>
);

const RerunForm = ({ rerun, model: current, busy, onClose, onRun }: RerunDialogProps & { rerun: Rerun }) => {
  const [{ names, words, join }] = useState(() => splitAttached(rerun.content));
  const [text, setText] = useState(words);
  const [model, setModel] = useState(current);
  const [running, setRunning] = useState(false);
  const { later, images, elements, startedGoal } = rerun;
  const { checkpointId } = rerun.replace;
  const empty = !text.trim() && names.length === 0 && images.length === 0 && elements.length === 0;

  const run = async () => {
    setRunning(true);
    try {
      if (await onRun(rerun, join(text), model)) onClose();
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Run this request again</DialogTitle>
        <DialogDescription>
          The new run takes the place of this request{later > 0 ? `, its reply and the ${later === 1 ? "request" : `${later} requests`} after it` : " and its reply"}.{" "}
          {checkpointId
            ? "Files go back to how they were before it, including your own edits since then. To get them back, open Version history and restore “Before running again”."
            : "There is no checkpoint from before it, so your files stay as they are now."}
        </DialogDescription>
      </DialogHeader>
      <AttachedNames names={names} />
      <Textarea
        aria-label="Your request"
        value={text}
        maxLength={MAX_PROMPT_LENGTH - (rerun.content.length - words.length)}
        disabled={running}
        onChange={(event) => setText(event.target.value)}
        className="max-h-[40dvh] overflow-y-auto"
      />
      {(images.length > 0 || elements.length > 0) && (
        <p className="text-sm text-muted-foreground">The pictures and page elements of this request are sent again.</p>
      )}
      {startedGoal && (
        <p className="text-sm text-muted-foreground">This starts one normal run, without the goal.</p>
      )}
      <AgentModelSelect value={model} onValueChange={setModel} disabled={running} triggerClassName="w-full justify-between border" />
      {checkpointId && <RestorePlan checkpointId={checkpointId as Id<"checkpoints">} />}
      {busy && !running && (
        <p role="status" className="text-sm text-muted-foreground">
          Something is running in this project. Wait until it ends, or stop it first.
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={running} onClick={onClose}>Cancel</Button>
        <Button type="button" disabled={running || busy || empty} onClick={() => void run()}>
          {running ? "Starting…" : "Run again"}
        </Button>
      </DialogFooter>
    </>
  );
};
