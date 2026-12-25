"use client";

import { ChevronUpIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { createStoredChoice } from "../hooks/use-stored-choice";
import { lastLogLine } from "../utils/last-log-line";

type TerminalChoice = "open" | "closed";

/** Whether the user keeps the preview terminal open, persisted per browser. */
export const usePreviewTerminal = createStoredChoice<TerminalChoice>(
  "codenaya:preview-terminal",
  (value): value is TerminalChoice => value === "open" || value === "closed",
  "closed",
);

const STATUSES: Record<string, { label: string; dot: string }> = {
  idle: { label: "Idle", dot: "bg-muted-foreground/50" },
  building: { label: "Building", dot: "bg-warning motion-safe:animate-pulse" },
  booting: { label: "Starting", dot: "bg-warning motion-safe:animate-pulse" },
  installing: { label: "Installing", dot: "bg-warning motion-safe:animate-pulse" },
  running: { label: "Running", dot: "bg-success" },
  ended: { label: "Ended", dot: "bg-muted-foreground/50" },
  error: { label: "Error", dot: "bg-destructive" },
};

export const PreviewStatusBadge = ({ status }: { status: string }) => {
  const { label, dot } = STATUSES[status] ?? STATUSES.idle;
  return (
    <span className="flex shrink-0 items-center gap-2 font-semibold text-foreground">
      <span aria-hidden="true" className={cn("size-[7px] rounded-full", dot)} />
      {label}
    </span>
  );
};

/**
 * The collapsed terminal: engine status and the latest output line, so new
 * output stays visible without giving up the preview's height.
 */
export const PreviewTerminalStrip = ({
  status,
  output,
  placeholder,
  onExpand,
}: {
  status: string;
  output: string;
  /** Shown until the engine writes its first line. */
  placeholder: string;
  onExpand: () => void;
}) => {
  const line = lastLogLine(output);

  return (
    <button
      type="button"
      onClick={onExpand}
      aria-expanded={false}
      title={line || undefined}
      data-status={status}
      className="group flex h-11 w-full shrink-0 items-center gap-2 border-t bg-background px-3.5 text-left text-[12.5px] transition-colors hover:bg-muted/60 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:h-8"
    >
      <PreviewStatusBadge status={status} />
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
        {line || placeholder}
      </span>
      <span className="shrink-0 flex items-center gap-2 text-muted-foreground transition-colors group-hover:text-foreground">
        Show logs
        <ChevronUpIcon aria-hidden="true" className="size-3.5" />
      </span>
    </button>
  );
};
