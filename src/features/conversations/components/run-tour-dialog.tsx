"use client";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useRunReport } from "../hooks/use-run-report";
import { ReportFileLink, RunReportDialog } from "./run-report-dialog";

/** A short tour of a finished run: what changed, why, and what to try out. Mount it to open it. */
export const RunTourDialog = ({
  messageId,
  onClose,
  onOpenFile,
}: {
  messageId: Id<"messages">;
  onClose: () => void;
  onOpenFile?: (path: string) => void;
}) => {
  const report = useRunReport(messageId);
  const tour = report instanceof Error ? null : report?.tour;
  const openFile = onOpenFile && ((path: string) => {
    onClose();
    onOpenFile(path);
  });

  return (
    <RunReportDialog
      messageId={messageId}
      report={report}
      title="What changed in this run"
      description="A short tour: what changed, why, and what to try out."
      notice={() => "A model reads the changes of this run and explains them."}
      action={{ label: "Explain changes", busy: "Writing the tour…" }}
      ready="The tour is ready."
      onClose={onClose}
    >
      {tour && (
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
                    <li key={path} className="min-w-0"><ReportFileLink path={path} onOpen={openFile} /></li>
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
      )}
    </RunReportDialog>
  );
};
