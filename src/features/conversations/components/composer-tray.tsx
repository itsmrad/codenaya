import { type ReactNode, useState } from "react";
import { ListEndIcon, PencilIcon, SquareIcon, TriangleAlertIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

import type { SendFailure } from "../send-failure";
import type { QueuedFollowUp } from "../store/chat-drafts";
import { LoaderGrid } from "./run-loader";

/** What the chat is doing right now, tucked behind the top edge of the composer: one row each. */
export const ComposerTray = ({ children }: { children: ReactNode }) => (
  <div className="mx-2 mt-2 -mb-3 divide-y divide-border overflow-hidden rounded-t-xl border border-b-0 bg-secondary pb-3 empty:hidden">
    {children}
  </div>
);

const ROW = "flex min-h-10 items-center gap-2 py-1 pr-1 pl-3 text-[13px] max-md:min-h-12 pointer-coarse:min-h-12";
const ROW_BUTTON = "h-8 rounded-lg px-2.5 max-md:h-11 pointer-coarse:h-11";
const ROW_ICON_BUTTON = cn(ROW_BUTTON, "w-8 px-0 max-md:w-11 pointer-coarse:w-11");

/** Stopping is its own control, away from Send, so neither is ever hit for the other. */
export const RunRow = ({
  onStop,
  onStopAndUndo,
  stopping,
  stoppingAndUndoing,
}: {
  onStop: () => void;
  /** Set when a checkpoint was taken before this run. */
  onStopAndUndo?: () => void;
  stopping: boolean;
  stoppingAndUndoing: boolean;
}) => (
  <div className={ROW}>
    <LoaderGrid />
    <span className="min-w-0 flex-1 truncate font-medium">Working</span>
    {onStopAndUndo && (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={ROW_BUTTON}
        disabled={stoppingAndUndoing || stopping}
        onClick={onStopAndUndo}
      >
        {stoppingAndUndoing ? "Restoring…" : "Stop & undo"}
      </Button>
    )}
    <span role="status" className="sr-only">{stopping && "Stopping the run"}</span>
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={stopping ? undefined : "Stop"}
          // Not `disabled`, which would drop keyboard focus.
          aria-disabled={stopping || undefined}
          className={cn(ROW_BUTTON, "bg-card dark:bg-card", stopping && "cursor-default opacity-50")}
          onClick={() => { if (!stopping) onStop(); }}
        >
          {stopping ? (
            "Stopping…"
          ) : (
            <>
              <SquareIcon className="size-3 fill-current" aria-hidden />
              Stop
            </>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>Stop (Esc twice)</TooltipContent>
    </Tooltip>
  </div>
);

/** The follow-up waiting for the run to end (#257). */
export const QueuedRow = ({
  followUp,
  confirmLabel,
  onConfirm,
  onEdit,
  onRemove,
}: {
  followUp: QueuedFollowUp;
  /** Set for one from before a reload (or from another tab): it waits for this click. */
  confirmLabel?: string;
  onConfirm: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) => (
  <div className={cn(ROW, confirmLabel && "flex-wrap gap-y-0")}>
    <ListEndIcon className="size-4 shrink-0 text-brand" aria-hidden />
    <span role="status" className="flex min-w-0 flex-1 items-center gap-2">
      <span className="shrink-0 font-medium">{confirmLabel ? "Queued earlier" : "Queued"}</span>
      <span className={cn("truncate text-muted-foreground", confirmLabel ? "min-w-24" : "min-w-0")} title={followUp.text}>
        {followUp.text}
      </span>
    </span>
    {/* After a reload the confirm button needs its own line, or the queued text shrinks to a letter. */}
    <span className={cn("flex shrink-0 items-center", confirmLabel && "w-full justify-end")}>
      {confirmLabel && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn(ROW_BUTTON, "mr-1 bg-card dark:bg-card")}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label="Edit queued message"
        title="Edit"
        className={ROW_ICON_BUTTON}
        onClick={onEdit}
      >
        <PencilIcon className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label="Remove queued message"
        title="Remove"
        className={ROW_ICON_BUTTON}
        onClick={onRemove}
      >
        <XIcon className="size-4" />
      </Button>
    </span>
  </div>
);

/** Why the last message was not sent, or may not have been. Its text is back in the box, so it stays until dismissed or sent again. */
export const SendFailureRow = ({
  failure,
  onDismiss,
}: {
  failure: SendFailure;
  onDismiss: () => void;
}) => {
  const { result, message, retryAt } = failure;
  const now = useNow(retryAt !== undefined);
  const wait = (at: number) => {
    const seconds = Math.ceil(((retryAt ?? 0) - at) / 1000);
    if (seconds <= 0) return "You can send it now.";
    return `Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
  };
  const [shownAt] = useState(now);
  return (
    <div className={cn(ROW, result === "unknown" ? "bg-warning-surface" : "bg-destructive-surface")}>
      <TriangleAlertIcon
        className={cn("size-4 shrink-0", result === "unknown" ? "text-warning" : "text-destructive")}
        aria-hidden
      />
      <p className="min-w-0 flex-1 py-1">
        <span role="alert">
          {message}
          {/* Announced once; the countdown beside it only ticks on screen. */}
          {retryAt && <span className="sr-only"> {wait(shownAt)}</span>}
        </span>
        {retryAt && (
          <span aria-hidden className="tabular-nums">
            {" "}
            {wait(now)}
          </span>
        )}
      </p>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label="Dismiss"
        title="Dismiss"
        className={cn(ROW_ICON_BUTTON, "self-start")}
        onClick={onDismiss}
      >
        <XIcon className="size-4" />
      </Button>
    </div>
  );
};
