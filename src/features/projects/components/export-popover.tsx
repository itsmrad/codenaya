import React from "react";
import ky, { HTTPError } from "ky";
import { z } from "zod";
import { toast } from "sonner";
import { useForm } from "@tanstack/react-form";
import {
  CheckCheckIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  LoaderIcon,
  XCircleIcon,
} from "lucide-react";

import { PanelDialog, type PanelDialogState } from "@/components/panel-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

import { cn } from "@/lib/utils";
import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";
import { useProjectCommands } from "@/lib/command-palette";
import { useSecurityGate } from "@/features/security/hooks/use-security-gate";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";

import { useDownloadZip } from "../hooks/use-download-zip";
import { useProject, useUnpushedRuns } from "../hooks/use-projects";
import { GITHUB_NOT_LINKED, GITHUB_SYNC_BRANCH, GITHUB_SYNC_CONFLICT } from "../constants";
import { githubReplyMessage } from "../utils/github-reply";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";
import { PullConflictDialog } from "./pull-conflict-dialog";
import {
  PullRequestDialog,
  PullRequestStatus,
  type PullRequestDraft,
  WAITS,
} from "./pull-request-dialog";
import { PullRequestReviewButton } from "./pull-request-review-button";
import { DownloadZipButton } from "./download-zip-button";
import { ReadmeBadgeSnippet } from "./readme-badge-snippet";

import { Id } from "../../../../convex/_generated/dataModel";
import Link from "next/link";

const formSchema = z.object({
  repoName: z
    .string()
    .min(1, "Repository name is required")
    .max(100, "Repository name is too long")
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      "Only alphanumeric characters, hyphens, underscores, and dots are allowed"
    ),
  visibility: z.enum(["public", "private"]),
  description: z.string().max(350, "Description is too long"),
});

type Job = "push" | "pullRequest" | "pull";

/** Why Pull waits, by what was started. */
const PULL_WAITS: Record<Job, string> = {
  push: "Pull is paused: a push is in progress.",
  pullRequest: "Pull is paused: a pull request is in progress.",
  pull: "Pull is paused: a pull is already in progress.",
};

interface ExportPopoverProps {
  projectId: Id<"projects">;
  trigger?: React.ReactNode;
  /** Where the palette's command opens the panel while the trigger is hidden: the first one on screen. */
  fallbackAnchorRefs?: React.RefObject<HTMLButtonElement | null>[];
  className?: string;
  /** Shows the panel in a dialog, opened from outside, instead of under a button. */
  dialog?: PanelDialogState;
  /** The menus reuse this panel without replacing the navbar command. */
  registerCommands?: boolean;
}

export const ExportPopover = ({ projectId, trigger, dialog, fallbackAnchorRefs, className, registerCommands = true }: ExportPopoverProps) => {
  const project = useProject(projectId);
  const [shown, setShown] = React.useState(false);
  const { open, onOpenChange: setOpen } = dialog ?? { open: shown, onOpenChange: setShown };
  const [commandAnchor, setCommandAnchor] = React.useState<HTMLButtonElement | null>(null);
  const [githubNotLinked, setGithubNotLinked] = React.useState(false);
  // Why the last pull needs a choice: local changes, or pushed ones not merged yet.
  const [pullConflict, setPullConflict] = React.useState<"changed" | "unmerged" | null>(null);
  const [drafting, setDrafting] = React.useState(false);
  const [draft, setDraft] = React.useState<PullRequestDraft | null>(null);
  const [sendingPullRequest, setSendingPullRequest] = React.useState(false);
  // What a button started, until it is done: that button says so, and Pull says why it waits.
  const [job, setJob] = React.useState<Job | null>(null);
  // Shown in the popover (draft, or an update with no dialog) or in the dialog.
  const [popoverError, setPopoverError] = React.useState<{ message: string; retry: boolean } | null>(null);
  const [dialogError, setDialogError] = React.useState<string | null>(null);
  // Where focus returns after the dialog: the reopened popover would put it on
  // "Push changes", one Enter away from pushing to the branch.
  const pullRequestButton = React.useRef<HTMLButtonElement>(null);
  // The draft can answer after Escape closed the popover.
  const popoverOpen = React.useRef(false);
  // A dialog is opened from outside.
  React.useEffect(() => {
    popoverOpen.current = open;
  }, [open]);
  const panel = React.useRef<HTMLDivElement>(null);
  const noteId = React.useId();

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      // The navbar trigger is hidden in compact layouts (#317).
      const anchor = fallbackAnchorRefs?.find((ref) => ref.current?.getClientRects().length);
      setCommandAnchor(anchor?.current ?? null);
    }
    if (!nextOpen) {
      setGithubNotLinked(false);
      setPopoverError(null);
    }
    popoverOpen.current = nextOpen;
    setOpen(nextOpen);
  };

  const failInPopover = (message: string, status: number, code?: string) => {
    // The popover already shows GithubNotLinkedAlert for this.
    if (code !== GITHUB_NOT_LINKED) setPopoverError({ message, retry: status === 502 });
    if (!popoverOpen.current) toast.error(message);
  };

  const gate = useSecurityGate(projectId);
  // Held here, not in its button: the button goes when the panel closes, its scan must not.
  const zip = useDownloadZip(projectId);
  const exportStatus = project?.exportStatus;
  const exportRepoUrl = project?.exportRepoUrl;
  const githubSync = project?.githubSync;
  const pullRequest = githubSync?.pullRequest;
  const unpushed = useUnpushedRuns(projectId);
  const working = drafting || sendingPullRequest ? "pullRequest" : job;
  const blocked = gate.checking || working !== null || !unpushed || unpushed.running;

  // A finished or failed job can swap the view away under the focused button.
  React.useEffect(() => {
    if (document.activeElement === document.body) panel.current?.focus();
  }, [exportStatus]);
  // Also opened from the chat's first-build card (#341), until the first export.
  useProjectCommands({ "export-github": !registerCommands || exportStatus === "completed" ? null : () => handleOpenChange(true) });

  const form = useForm({
    defaultValues: {
      repoName: project?.name?.replace(/[^a-zA-Z0-9._-]/g, "-") ?? "",
      visibility: "private" as "public" | "private",
      description: "",
    },
    validators: {
      onSubmit: formSchema,
    },
    onSubmit: ({ value }) => gate.guard(() => startExport(value)),
  });

  /** Posts to a GitHub route, showing why it failed. Undefined when it did. */
  const postGithub = async <T,>(
    url: string,
    json: object,
    failed: string,
    onFail?: (fail: { message: string; status: number; code?: string }) => void
  ) => {
    setGithubNotLinked(false);
    setPopoverError(null);
    try {
      return await ky.post(url, { json, timeout: SERVER_ROUTE_TIMEOUT_MS }).json<T>();
    } catch (error) {
      if (error instanceof HTTPError) {
        // A proxy or a crash can answer with HTML.
        const body = await error.response
          .json<{ error?: string; code?: string; unmerged?: boolean }>()
          .catch(() => null);
        if (body?.code === GITHUB_NOT_LINKED) {
          setGithubNotLinked(true);
          if (onFail) {
            onFail({
              message: "Connect your GitHub account in your account settings, then try again.",
              status: error.response.status,
              code: GITHUB_NOT_LINKED,
            });
          }
          return;
        }
        if (body?.code === GITHUB_SYNC_CONFLICT) {
          setPullConflict(body.unmerged ? "unmerged" : "changed");
          return;
        }
        const message = githubReplyMessage({
          status: error.response.status,
          body,
          retryAfter: error.response.headers.get("Retry-After"),
          fallback: failed,
        });
        if (onFail) onFail({ message, status: error.response.status });
        else toast.error(message);
        return;
      }
      if (onFail) onFail({ message: failed, status: 0 });
      else toast.error(failed);
    }
  };

  const startJob = async (
    url: string,
    json: object,
    messages: { started: string; failed: string }
  ) => {
    const result = await postGithub<{ upToDate?: boolean }>(url, json, messages.failed);
    if (result) toast.success(result.upToDate ? "Already up to date" : messages.started);
  };

  const startExport = (value: z.infer<typeof formSchema>) =>
    startJob(
      "/api/github/export",
      {
        projectId,
        repoName: value.repoName,
        visibility: value.visibility,
        description: value.description || undefined,
      },
      { started: "Export started...", failed: "Unable to export repository" }
    );

  const during = async (next: Job, work: () => unknown) => {
    setJob(next);
    try {
      await work();
    } finally {
      setJob(null);
    }
  };
  /** A button press: the secret scan first, then `proceed`. */
  const scanThen = (next: Job, proceed: (acknowledged: boolean) => unknown) =>
    during(next, () => gate.guard(proceed));

  const startPush = () =>
    during("push", () =>
      startJob(
        "/api/github/push",
        { projectId },
        { started: "Push started...", failed: "Unable to push changes" }
      )
    );

  const sendPullRequest = async (
    json: { title?: string; body?: string },
    acknowledged: boolean,
    where: "dialog" | "popover"
  ) => {
    if (where === "dialog") setDialogError(null);
    else setPopoverError(null);
    setSendingPullRequest(true);
    try {
      const result = await postGithub<{ upToDate?: boolean }>(
        "/api/github/push",
        { projectId, pullRequest: json, acknowledged },
        "Unable to send the pull request",
        ({ message, status, code }) => {
          const text =
            status === 0
              ? "The pull request may have been sent. Check the export panel before trying again."
              : message;
          if (where === "dialog") setDialogError(text);
          else failInPopover(text, status, code);
        }
      );
      if (!result) return false;
      toast.success(result.upToDate ? "Already up to date" : "Sending to the pull request...");
      return true;
    } finally {
      setSendingPullRequest(false);
    }
  };

  // Asks the server first: an open pull request is updated as it is, and a new
  // one gets a title and description to edit.
  const startPullRequest = (acknowledged: boolean) =>
    during("pullRequest", async () => {
      setDrafting(true);
      setPopoverError(null);
      const result = await postGithub<{ open: object } | { title: string; body: string }>(
        "/api/github/push/draft",
        { projectId },
        "Unable to prepare the pull request",
        ({ message, status, code }) => failInPopover(message, status, code)
      );
      setDrafting(false);
      if (!result) return;
      if ("open" in result) await sendPullRequest({}, acknowledged, "popover");
      else {
        setDialogError(null);
        setDraft({ ...result, acknowledged });
      }
    });

  const startPull = (overwrite?: boolean) =>
    during("pull", () =>
      startJob(
        "/api/github/pull",
        { projectId, overwrite },
        { started: "Pull started...", failed: "Unable to pull changes" }
      )
    );

  const pullRequestLabel = () => {
    if (drafting) return "Preparing pull request...";
    if (sendingPullRequest) return "Sending to the pull request...";
    if (gate.checking && working === "pullRequest") return "Checking for secrets...";
    return pullRequest ? "Update pull request" : "Open pull request";
  };

  const submitLabel = (isSubmitting: boolean) => {
    if (gate.checking) return "Checking for secrets...";
    return isSubmitting ? "Creating..." : "Create repository";
  };

  const handleCancelExport = async () => {
    await ky.post("/api/github/export/cancel", {
      json: { projectId },
    });
  };

  const handleResetExport = async () => {
    await ky.post("/api/github/export/reset", {
      json: { projectId },
    });
    handleOpenChange(false);
  };

  const renderContent = () => {
    if (exportStatus === "exporting") {
      return (
        <div className="flex flex-col items-center gap-3">
          <LoaderIcon className="size-6 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {githubSync ? "Syncing with GitHub..." : "Exporting to GitHub..."}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            onClick={handleCancelExport}
          >
            Cancel
          </Button>
        </div>
      );
    }

    if (exportStatus === "completed" && exportRepoUrl && !githubSync) {
      return (
        <div className="flex flex-col items-center gap-3">
          <CheckCircle2Icon className="size-6 text-success" />
          <p className="text-sm font-medium">Repository created</p>
          <p className="text-xs text-muted-foreground text-center">
            Your project has been exported to GitHub.
          </p>
          <div className="flex flex-col w-full gap-2">
            <Button size="sm" className="w-full" asChild>
              <Link href={exportRepoUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon className="size-4 mr-1" />
                View on GitHub
              </Link>
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={handleResetExport}
            >
              Close
            </Button>
          </div>
          <ReadmeBadgeSnippet repoUrl={exportRepoUrl} />
        </div>
      )
    }

    if (exportStatus === "failed") {
      return (
        <div className="flex flex-col items-center gap-3">
          <XCircleIcon className="size-6 text-destructive" />
          <p className="text-sm font-medium">
            {githubSync ? "Unable to sync" : "Unable to export"}
          </p>
          <p className="text-xs text-muted-foreground text-center" role="alert">
            {project?.exportError ?? "Something went wrong. Please try again."}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="w-full"
            onClick={handleResetExport}
          >
            Retry
          </Button>
        </div>
      );
    }

    if (githubSync) {
      const repoUrl = `https://github.com/${githubSync.repo}`;
      return (
        <div className="space-y-4">
          <div className="space-y-1">
            <h4 className="font-medium text-sm">Sync with GitHub</h4>
            <p className="text-xs text-muted-foreground break-all">
              Linked to{" "}
              <span className="font-medium text-foreground">{githubSync.repo}</span>{" "}
              ({githubSync.branch})
            </p>
          </div>
          {exportStatus === "cancelled" && (
            <p className="text-xs text-muted-foreground">
              Sync cancelled. If a pull had started changing files, restore its
              &ldquo;Before pull&rdquo; checkpoint from the history.
            </p>
          )}
          {pullRequest && (
            <PullRequestStatus pullRequest={pullRequest} branch={githubSync.branch} />
          )}
          {githubSync.syncBranchSha && !pullRequest && (
            <p className="text-xs text-muted-foreground">
              {githubSync.branch} changed on GitHub, so your changes are on the{" "}
              <span className="font-medium text-foreground">{GITHUB_SYNC_BRANCH}</span> branch.{" "}
              <Link
                href={`${repoUrl}/compare/${githubSync.branch}...${GITHUB_SYNC_BRANCH}?expand=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                Open a pull request
              </Link>
            </p>
          )}
          {unpushed && (
            <p id={`${noteId}runs`} className="text-xs text-muted-foreground">
              {unpushed.running
                ? "An agent run is in progress. Push or pull once it finishes."
                : unpushed.count === 0
                ? pullRequest
                  ? "No new agent runs. Manual edits are sent too."
                  : "No agent runs to push. Manual edits are pushed too."
                : `${unpushed.count}${unpushed.more ? "+" : ""} agent ${unpushed.count === 1 && !unpushed.more ? "run" : "runs"} ${pullRequest ? "not in the pull request" : "not pushed"} yet.`}
            </p>
          )}
          {githubNotLinked && <GithubNotLinkedAlert />}
          {popoverError && (
            <Alert variant="destructive">
              <AlertDescription>
                <p>{popoverError.message}</p>
                {popoverError.retry && (
                  <Button
                    size="sm"
                    variant="outline"
                    className={`mt-2 ${WAITS}`}
                    aria-disabled={blocked}
                    onClick={() => {
                      if (blocked) return;
                      // This button goes with the error: hand the keyboard on first.
                      pullRequestButton.current?.focus();
                      void scanThen("pullRequest", startPullRequest);
                    }}
                  >
                    Try again
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}
          <div className="flex flex-col w-full gap-2">
            {/* The open pull request's own action comes first. */}
            <div className={pullRequest ? "flex flex-col-reverse gap-2" : "flex flex-col gap-2"}>
              <Button
                size="sm"
                variant={pullRequest ? "outline" : "default"}
                className={`w-full ${WAITS}`}
                aria-disabled={blocked}
                onClick={() => {
                  if (!blocked) void scanThen("push", startPush);
                }}
              >
                {gate.checking && working === "push" ? "Checking for secrets..." : "Push changes"}
              </Button>
              <Button
                ref={pullRequestButton}
                size="sm"
                variant={pullRequest ? "default" : "outline"}
                className={`w-full ${WAITS}`}
                aria-disabled={blocked}
                onClick={() => {
                  if (!blocked) void scanThen("pullRequest", startPullRequest);
                }}
              >
                {pullRequestLabel()}
              </Button>
            </div>
            <Button
              size="sm"
              variant="outline"
              className={`w-full ${WAITS}`}
              // A running agent would write over the pulled files, and the
              // syncing view would hide why a pull request failed.
              aria-disabled={blocked}
              aria-describedby={
                [unpushed?.running && `${noteId}runs`, working && `${noteId}wait`].filter(Boolean).join(" ") ||
                undefined
              }
              onClick={() => {
                if (!blocked) void startPull();
              }}
            >
              Pull from GitHub
            </Button>
            {working && (
              <p id={`${noteId}wait`} className="text-xs text-muted-foreground">
                {PULL_WAITS[working]}
              </p>
            )}
            <PullRequestReviewButton projectId={projectId} number={pullRequest?.number} className="w-full" />
            <Button size="sm" variant="outline" className="w-full" asChild>
              <Link href={repoUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon className="size-4 mr-1" />
                View on GitHub
              </Link>
            </Button>
          </div>
        </div>
      );
    }

    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          form.handleSubmit();
        }}
      >
        <div className="space-y-4">
          <div className="space-y-1">
            <h4 className="font-medium text-sm">Export to GitHub</h4>
            <p className="text-xs text-muted-foreground">
              Export your project to a GitHub repository.
            </p>
          </div>
          <form.Field name="repoName">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid;

              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={field.name}>
                    Repository name
                  </FieldLabel>
                  <Input
                    id={field.name}
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    aria-invalid={isInvalid}
                    placeholder="my-project"
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              );
            }}
          </form.Field>

          <form.Field name="visibility">
            {(field) => {
              return (
                <Field>
                  <FieldLabel htmlFor={field.name}>
                    Visibility
                  </FieldLabel>
                  <Select
                    value={field.state.value}
                    onValueChange={(value: "public" | "private") =>
                      field.handleChange(value)
                    }
                  >
                    <SelectTrigger id={field.name}>
                      <SelectValue placeholder="Select visibility" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="private">Private</SelectItem>
                      <SelectItem value="public">Public</SelectItem>
                    </SelectContent>
                  </Select>
            
                </Field>
              );
            }}
          </form.Field>

          <form.Field name="description">
            {(field) => {
              const isInvalid =
                field.state.meta.isTouched && !field.state.meta.isValid;

              return (
                <Field data-invalid={isInvalid}>
                  <FieldLabel htmlFor={field.name}>
                    Description
                  </FieldLabel>
                  <Textarea
                    id={field.name}
                    name={field.name}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    aria-invalid={isInvalid}
                    placeholder="A short description of your project"
                    rows={2}
                  />
                  {isInvalid && <FieldError errors={field.state.meta.errors} />}
                </Field>
              );
            }}
          </form.Field>

          {githubNotLinked && (
            <GithubNotLinkedAlert />
          )}

          <form.Subscribe
            selector={(state) => [state.canSubmit, state.isSubmitting]}
          >
            {([canSubmit, isSubmitting]) => (
              <Button
                type="submit"
                size="sm"
                className="w-full"
                disabled={!canSubmit || isSubmitting}
              >
                {submitLabel(isSubmitting)}
              </Button>
            )}
          </form.Subscribe>
        </div>
      </form>
    )
  };

  const getStatusIcon = () => {
    if (exportStatus === "exporting") {
      return <LoaderIcon className="size-3.5 animate-spin" />;
    }
    if (exportStatus === "completed") {
      return <CheckCheckIcon className="size-3.5 text-success" />;
    }
    if (exportStatus === "failed") {
      return <XCircleIcon className="size-3.5 text-destructive" />;
    }
    return null;
  };

  // In the panel while it is open, and outside it once closed, so Escape during a
  // scan can't swallow what the scan finds.
  const scanDialogs = (
    <>
      <SecurityScanDialog pending={gate.pending} onDismiss={gate.dismiss} />
      <SecurityScanDialog pending={zip.gate.pending} onDismiss={zip.gate.dismiss} />
    </>
  );

  const hasUnpushed = !!unpushed && unpushed.count > 0;
  const triggerLabel = hasUnpushed ? "Export (unpushed changes)" : "Export";

  const content = (
    <>
      {renderContent()}
      {open && scanDialogs}
      <div className="mt-4 border-t pt-4">
        <DownloadZipButton zip={zip} />
      </div>
    </>
  );
  // On top of the panel, or alone while it is closed.
  const dialogs = (
    <>
      {!open && scanDialogs}
      {githubSync && (
        <PullConflictDialog
          branch={githubSync.branch}
          open={pullConflict !== null}
          unmerged={pullConflict === "unmerged"}
          pullRequestNumber={pullRequest?.number}
          onOpenChange={(open) => !open && setPullConflict(null)}
          // Reopened: the dialog's click closed the popover, which shows the
          // progress and the secret scan.
          onOverwrite={() => {
            handleOpenChange(true);
            void startPull(true);
          }}
          onKeepLocal={() => {
            handleOpenChange(true);
            void (pullRequest ? scanThen("pullRequest", startPullRequest) : scanThen("push", startPush));
          }}
        />
      )}
      <PullRequestDialog
        draft={draft}
        error={dialogError}
        sending={sendingPullRequest}
        returnFocusRef={pullRequestButton}
        fallbackFocusRef={panel}
        // Reopened either way, so the user is back where they were.
        onClose={() => {
          setDraft(null);
          setDialogError(null);
          handleOpenChange(true);
        }}
        onSubmit={async ({ title, body, acknowledged }) => {
          const sent = await sendPullRequest({ title, body }, acknowledged, "dialog");
          if (!sent) return;
          setDraft(null);
          handleOpenChange(true);
        }}
      />
    </>
  );

  if (dialog) {
    return (
      <>
        <PanelDialog ref={panel} title="Export" open={open} onOpenChange={handleOpenChange}>{content}</PanelDialog>
        {dialogs}
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      {commandAnchor && <PopoverAnchor virtualRef={{ current: commandAnchor }} />}
      <PopoverTrigger asChild>
        {trigger ?? <button
          type="button"
          aria-label={triggerLabel}
          title={triggerLabel}
          className={cn("relative gap-1.5", className)}
        >
          {getStatusIcon()}
          Export
          {hasUnpushed && (
            <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
          )}
        </button>}
      </PopoverTrigger>
      <PopoverContent
        ref={panel}
        // Scrolls on short screens instead of running off the top.
        className="w-80 max-h-(--radix-popover-content-available-height) overflow-y-auto"
        collisionPadding={8}
        align="start"
        onCloseAutoFocus={commandAnchor ? (event) => {
          event.preventDefault();
          commandAnchor.focus();
        } : undefined}
      >
        {content}
      </PopoverContent>
      {dialogs}
    </Popover>
  );
};
