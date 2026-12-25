"use client";

import { type ReactNode, useState } from "react";
import { Loader2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCredits } from "@/features/billing/plans";
import { useNow } from "@/hooks/use-now";

import type { Id } from "../../../../convex/_generated/dataModel";
import { requestRunReport, type useRunReport } from "../hooks/use-run-report";

/** As long as the server keeps a report reserved (`REPORT_LEASE_MS`): after that it was lost. */
const WRITING_MAX_MS = 3 * 60_000;

type Report = Exclude<ReturnType<typeof useRunReport>, Error | undefined>;

/**
 * The window around what a model writes about a run: first the notice that it
 * uses credits and the button that starts it, then `children` with the saved
 * result. Mount it to open it.
 */
export const RunReportDialog = ({
  messageId,
  kind,
  report: result,
  title,
  description,
  notice,
  action,
  ready,
  onClose,
  children,
}: {
  messageId: Id<"messages">;
  kind?: "review";
  report: ReturnType<typeof useRunReport>;
  title: string;
  description: string;
  /** What will happen, before the sentence about credits. */
  notice: (report: Report) => string;
  /** The button, and what it says while the model works. */
  action: { label: string; busy: string };
  /** Said to screen readers once the result is there. */
  ready: string;
  onClose: () => void;
  /** The result. Null until there is one. */
  children: ReactNode;
}) => {
  const report = result instanceof Error ? undefined : result;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedAt = report?.startedAt ?? null;
  const now = useNow(startedAt !== null);
  const written = Boolean(children);
  const busy = !written && (sending || (startedAt !== null && now - startedAt < WRITING_MAX_MS));

  const start = async () => {
    setError(null);
    setSending(true);
    setError(await requestRunReport(messageId, kind));
    setSending(false);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-6 py-4 pr-12 text-left">
          <DialogTitle className="text-base">{title}</DialogTitle>
          <DialogDescription>
            {written && report?.modelLabel
              ? `${report.modelLabel}${report.credits > 0 ? ` · ${formatCredits(report.credits)} ${report.credits === 1 ? "credit" : "credits"}` : ""}`
              : description}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-6 overflow-y-auto p-6 text-sm/6 [overflow-wrap:anywhere]">
          {result instanceof Error ? (
            <p className="text-muted-foreground">Couldn&apos;t load this. Close and open it again.</p>
          ) : written ? (
            children
          ) : !report ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : (
            <>
              <p>
                {notice(report)}{" "}
                {report.ownKey ? "It runs on your own key" : "This uses credits"}, once: the result stays with the run.
              </p>
              <Button type="button" onClick={start} disabled={busy}>
                {busy && <Loader2Icon className="animate-spin motion-reduce:animate-none" />}
                {busy ? action.busy : action.label}
              </Button>
            </>
          )}
          <p role="status" className={error && !written ? "text-destructive" : "sr-only"}>
            {written ? ready : busy ? `${action.busy} This can take a minute.` : error}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/** A file named in a report. Opens it and closes the window. */
export const ReportFileLink = ({
  path,
  line,
  onOpen,
}: {
  path: string;
  line?: number;
  onOpen?: (path: string) => void;
}) => (
  <Button
    type="button"
    variant="link"
    className="h-auto max-w-full p-0 text-left font-mono text-xs whitespace-normal max-md:py-1.5"
    disabled={!onOpen}
    onClick={() => onOpen?.(path)}
  >
    {line ? `${path}:${line}` : path}
  </Button>
);
