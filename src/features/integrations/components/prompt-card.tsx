import type { ReactNode } from "react";
import { format } from "date-fns";
import { CircleHelpIcon, ClockIcon, TriangleAlertIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/** `m:ss`, floored at zero. */
const formatRemaining = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

interface PromptCardProps {
  id: string;
  /** A question looks neutral: only an approval warns. */
  kind: "approval" | "question";
  /** Names the card for a screen reader. */
  label: string;
  title: ReactNode;
  note?: string;
  detail?: { label: string; text: string };
  /** What the card says while it waits, before the time left. */
  waiting: string;
  /** What it says once it lapsed, in place of `children`. */
  lapsed: string;
  expiresAt: number;
  now: number;
  isExpired: boolean;
  /** The controls that answer it. */
  children: ReactNode;
}

/** Something the agent waits for, above the message box: an approval or a question. */
export const PromptCard = ({
  id,
  kind,
  label,
  title,
  note,
  detail,
  waiting,
  lapsed,
  expiresAt,
  now,
  isExpired,
  children,
}: PromptCardProps) => (
  <div
    // The "Needs you" list leaves out a question that is on screen here.
    data-approval-prompt={id}
    role="region"
    aria-label={label}
    className={cn(
      "rounded-lg border p-4 text-left",
      kind === "question" ? "border-border bg-card" : "border-warning/30 bg-warning-surface",
      isExpired && "border-border/60 bg-muted/30"
    )}
  >
    <div className="flex items-start gap-2">
      {isExpired ? (
        <ClockIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
      ) : kind === "question" ? (
        <CircleHelpIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
      ) : (
        <TriangleAlertIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-warning"
        />
      )}

      <div className="min-w-0 flex-1 space-y-2">
        {/* Static content, so `role="alert"` announces the arrival once
            instead of re-announcing as the countdown ticks. */}
        <div role="alert" className="space-y-1">
          <p className="text-xs font-medium break-words text-foreground">{title}</p>
          {note && <p className="text-xs leading-relaxed text-muted-foreground">{note}</p>}
        </div>

        {detail && (
          <pre
            aria-label={detail.label}
            tabIndex={0}
            className="max-h-40 overflow-auto rounded-md border border-border/60 bg-background/80 p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {detail.text}
          </pre>
        )}

        {isExpired ? (
          // Announced once when it flips, unlike the per-second countdown.
          <p role="status" className="text-xs text-muted-foreground">{lapsed}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {/* Text state, not colour, carries the status. The ticking
                  figure is visual-only; the absolute deadline below is the
                  stable cue screen readers get, so the countdown is never
                  the only signal. */}
              <span>{waiting}</span>
              <span aria-hidden="true" className="text-muted-foreground/40">
                {" · "}
              </span>
              <span aria-hidden="true" className="font-mono">
                {formatRemaining(expiresAt - now)} left
              </span>
              <span className="sr-only">
                , expires at {format(expiresAt, "HH:mm")}
              </span>
              {" "}
              <span aria-hidden="true" className="whitespace-nowrap">
                (expires {format(expiresAt, "HH:mm")})
              </span>
            </p>

            {children}
          </>
        )}
      </div>
    </div>
  </div>
);
