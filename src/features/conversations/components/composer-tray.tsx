import { type ReactNode, useState } from "react";
import { TriangleAlertIcon, XIcon } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

import type { SendFailure } from "../send-failure";

/** What the chat is doing right now, tucked behind the top edge of the composer: one row each. */
export const ComposerTray = ({ children }: { children: ReactNode }) => (
  <div className="mx-2.25 mt-2 -mb-3 divide-y divide-border overflow-hidden rounded-t-[14px] border border-b-0 bg-muted pb-3 empty:hidden">
    {children}
  </div>
);

export const ROW = "flex min-h-10.25 items-center gap-2 py-1 pr-1.25 pl-3 text-[13.5px] max-md:min-h-12 pointer-coarse:min-h-12";
export const ROW_BUTTON = "h-8 rounded-sm px-2.5 max-md:h-11 pointer-coarse:h-11";
export const ROW_ICON_BUTTON = cn(ROW_BUTTON, "w-8 px-0 max-md:w-11 pointer-coarse:w-11");

/** In place of the composer in a bot's chat, where nobody can reply. `children` are the tray's rows. */
export const BotChatNote = ({ children, onLeave }: { children?: ReactNode; onLeave: () => void }) => (
  <div className="px-3 pb-[max(12px,env(safe-area-inset-bottom))]">
    <ComposerTray>{children}</ComposerTray>
    <div className="relative flex flex-wrap items-center justify-between gap-3 rounded-[14px] border bg-card px-4 py-3.5">
      <p className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">
        This is a bot&apos;s chat. You can read it, but not reply.
      </p>
      <Button type="button" size="sm" variant="outline" className={ROW_BUTTON} onClick={onLeave}>
        Back to your chat
      </Button>
    </div>
  </div>
);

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
    <Glyph name="running" size={15} animate className="shrink-0 text-brand-text" />
    <span className="min-w-0 flex-1 truncate font-semibold">Working</span>
    {onStopAndUndo && (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={cn(ROW_BUTTON, "text-[13.5px] text-muted-foreground hover:text-foreground")}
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
          className={cn(ROW_BUTTON, "h-7.5 gap-1.75 px-3 text-[13px] has-[>svg]:px-3 border-input bg-card shadow-none dark:border-input dark:bg-card", stopping && "cursor-default opacity-50")}
          onClick={() => { if (!stopping) onStop(); }}
        >
          {stopping ? (
            "Stopping…"
          ) : (
            <>
              <Glyph name="stopped" size={15} />
              Stop
            </>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>Stop (Esc twice)</TooltipContent>
    </Tooltip>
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
