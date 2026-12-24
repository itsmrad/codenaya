"use client";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { convexErrorMessage } from "@/lib/convex-error";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useChatSendBlock, useQueueChatMessage } from "../hooks/use-queue-chat-message";
import { type RunProblem, useRunReport, useSetProblemState } from "../hooks/use-run-report";
import { ReportFileLink, RunReportDialog } from "./run-report-dialog";

/** The chat request "Fix this" sends for a problem. */
export const fixProblemMessage = ({ title, detail, file, line }: RunProblem) =>
  [
    "A second model read your changes and found this problem. Check that it is real, then fix it and change nothing else.",
    [title, file && `File: ${file}${line ? ` (Line ${line})` : ""}`, detail].filter(Boolean).join("\n"),
  ].join("\n\n");

/**
 * A second opinion on a finished run: real problems another model found in
 * what is new since the last review. Never starts by itself. Mount it to open it.
 */
export const RunReviewDialog = ({
  messageId,
  projectId,
  onClose,
  onOpenFile,
}: {
  messageId: Id<"messages">;
  projectId: Id<"projects">;
  onClose: () => void;
  onOpenFile?: (path: string) => void;
}) => {
  const report = useRunReport(messageId, "review");
  const problems = report instanceof Error ? null : report?.problems;
  const setProblemState = useSetProblemState();
  const queueChatMessage = useQueueChatMessage();
  const block = useChatSendBlock(projectId);
  const openFile = onOpenFile && ((path: string) => {
    onClose();
    onOpenFile(path);
  });

  const setState = (index: number, state: RunProblem["state"]) =>
    setProblemState({ messageId, index, ...(state && { state }) }).catch((error: unknown) => {
      toast.error(convexErrorMessage(error, "Couldn't save this. Try again."));
    });

  const fix = (problem: RunProblem, index: number) => {
    // It counts as sent only once the chat has it.
    queueChatMessage({ projectId, text: fixProblemMessage(problem), onSent: () => void setState(index, "sent") });
    toast.success("The problem goes to the chat, once the agent is free.");
  };

  return (
    <RunReportDialog
      messageId={messageId}
      kind="review"
      report={report}
      title="Second opinion"
      description="Another model looks for real problems in the changes."
      notice={({ runs }) =>
        runs > 1
          ? `A model that didn't write them reads the changes of the last ${runs} runs, all that is new since the last review, and lists real problems.`
          : "A model that didn't write them reads the changes of this run and lists real problems."
      }
      action={{ label: "Get a second opinion", busy: "Reading the changes…" }}
      ready={problems?.length ? `${problems.length} ${problems.length === 1 ? "problem" : "problems"} found.` : "No real problems found."}
      onClose={onClose}
    >
      {problems && (problems.length === 0 ? (
        <p>No real problems found. A review can miss things, so still try the app yourself.</p>
      ) : (
        <ul className="space-y-6">
          {problems.map((problem, index) => {
            const { title, detail, file, line, state } = problem;
            const aside = state === "not_important";
            return (
              <li key={index} className="space-y-2">
                <h3 className={cn("font-semibold", aside && "text-muted-foreground")}>{title}</h3>
                {!aside && (
                  <>
                    <p>{detail}</p>
                    {file && <ReportFileLink path={file} line={line} onOpen={openFile} />}
                  </>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {state ? (
                    <>
                      <span className="text-muted-foreground">{aside ? "Not important" : "Sent to the chat"}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="pointer-coarse:h-11"
                        aria-label={`Bring back: ${title}`}
                        onClick={() => setState(index, undefined)}
                      >
                        Bring back
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="pointer-coarse:h-11"
                        aria-label={`Fix this: ${title}`}
                        disabled={block !== null}
                        title={block === "other-project" ? "A message to another project is waiting" : undefined}
                        onClick={() => fix(problem, index)}
                      >
                        {block === "sending" ? "Waiting to send…" : "Fix this"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="pointer-coarse:h-11"
                        aria-label={`Not important: ${title}`}
                        onClick={() => setState(index, "not_important")}
                      >
                        Not important
                      </Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ))}
    </RunReportDialog>
  );
};
