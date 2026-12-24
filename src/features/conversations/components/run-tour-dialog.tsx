"use client";

import { useState } from "react";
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
import { requestRunTour, useRunReport } from "../hooks/use-run-report";

/** As long as the server keeps a report reserved (`REPORT_LEASE_MS`): after that it was lost. */
const WRITING_MAX_MS = 3 * 60_000;

/**
 * A short tour of a finished run: what changed, why, and what to try out. It
 * is written once, on a click that says it uses credits, and saved with the run.
 * Mount it to open it.
 */
export const RunTourDialog = ({
  messageId,
  onClose,
  onOpenFile,
}: {
  messageId: Id<"messages">;
  onClose: () => void;
  onOpenFile?: (path: string) => void;
}) => {
  const result = useRunReport(messageId);
  const report = result instanceof Error ? undefined : result;
  const tour = report?.tour;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedAt = report?.startedAt ?? null;
  const now = useNow(startedAt !== null);
  const writing = !tour && (sending || (startedAt !== null && now - startedAt < WRITING_MAX_MS));

  const write = async () => {
    setError(null);
    setSending(true);
    setError(await requestRunTour(messageId));
    setSending(false);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-6 py-4 pr-12 text-left">
          <DialogTitle className="text-base">What changed in this run</DialogTitle>
          <DialogDescription>
            {tour
              ? [report.modelLabel, report.credits > 0 && `${formatCredits(report.credits)} ${report.credits === 1 ? "credit" : "credits"}`]
                  .filter(Boolean)
                  .join(" · ") || "Saved with the run."
              : "A short tour: what changed, why, and what to try out."}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-6 overflow-y-auto p-6 text-sm/6 [overflow-wrap:anywhere]">
          {result instanceof Error ? (
            <p className="text-muted-foreground">Couldn&apos;t load this. Close and open it again.</p>
          ) : tour ? (
            <>
              <p>{tour.summary}</p>
              {tour.groups.map((group, index) => (
                <section key={index} className="space-y-2">
                  <h3 className="font-semibold">{group.title}</h3>
                  <p>{group.what}</p>
                  <p className="text-muted-foreground">Why: {group.why}</p>
                  {group.files.length > 0 && (
                    <ul aria-label={`Files of ${group.title}`} className="flex flex-wrap gap-x-4 gap-y-1">
                      {group.files.map((path) => (
                        <li key={path} className="min-w-0">
                          <Button
                            type="button"
                            variant="link"
                            className="h-auto max-w-full p-0 text-left font-mono text-xs whitespace-normal max-md:py-1.5"
                            disabled={!onOpenFile}
                            onClick={() => {
                              onClose();
                              onOpenFile?.(path);
                            }}
                          >
                            {path}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
              {tour.tryOut.length > 0 && (
                <section className="space-y-2">
                  <h3 className="font-semibold">Try it out</h3>
                  <ul className="list-disc space-y-1 pl-5">
                    {tour.tryOut.map((step, index) => <li key={index}>{step}</li>)}
                  </ul>
                </section>
              )}
            </>
          ) : report === undefined ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : (
            <>
              <p>
                A model reads the changes of this run and explains them.{" "}
                {report.ownKey ? "It runs on your own key" : "This uses credits"}, once: the tour stays with the run.
              </p>
              <Button type="button" onClick={write} disabled={writing}>
                {writing && <Loader2Icon className="animate-spin motion-reduce:animate-none" />}
                {writing ? "Writing the tour…" : "Explain changes"}
              </Button>
            </>
          )}
          <p role="status" className={error && !tour ? "text-destructive" : "sr-only"}>
            {tour ? "The tour is ready." : writing ? "Writing the tour. This can take a minute." : error}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
};
