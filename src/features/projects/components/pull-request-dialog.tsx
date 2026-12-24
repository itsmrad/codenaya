"use client";

import Link from "next/link";
import { type RefObject, useState } from "react";
import { ExternalLinkIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { PR_BODY_MAX, PR_TITLE_MAX } from "../pull-request";

/**
 * For a button that waits: aria-disabled, not disabled, because a disabled button drops
 * the keyboard and its reason is never read. It also stays put when pressed.
 */
export const WAITS =
  "aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:active:[transform:none]";

export interface PullRequestDraft {
  title: string;
  body: string;
  // The user continued past the secret check's findings.
  acknowledged: boolean;
}

/** Where the changes went, with a link to it (ADR 0018). */
export const PullRequestStatus = ({
  pullRequest,
  branch,
}: {
  pullRequest: NonNullable<NonNullable<Doc<"projects">["githubSync"]>["pullRequest"]>;
  branch: string;
}) => (
  <div className="space-y-1 text-xs text-muted-foreground">
    <p>
      Changes were sent to a pull request into {branch}. To push straight to{" "}
      {branch} instead, merge or close it first.
    </p>
    {pullRequest.baseMoved && (
      <p className="text-foreground">
        {branch} had new commits when you last sent changes. Check the pull
        request for conflicts before merging.
      </p>
    )}
    <Link
      href={pullRequest.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
    >
      View pull request #{pullRequest.number}
      <ExternalLinkIcon aria-hidden className="size-3" />
    </Link>
  </div>
);

/** The title and description of a new pull request, filled in and editable. */
export const PullRequestDialog = ({
  draft,
  error,
  sending,
  returnFocusRef,
  fallbackFocusRef,
  onClose,
  onSubmit,
}: {
  draft: PullRequestDraft | null;
  error: string | null;
  sending: boolean;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  /** For when that button's view is gone by the time the dialog closes. */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSubmit: (value: PullRequestDraft) => void;
}) => (
  <Dialog
    open={draft !== null}
    onOpenChange={(open) => {
      // A failed send has to land in an open dialog, or nobody sees it.
      if (!open && !sending) onClose();
    }}
  >
    <DialogContent
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      showCloseButton={!sending}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        (returnFocusRef.current ?? fallbackFocusRef?.current)?.focus();
      }}
      onEscapeKeyDown={(event) => {
        if (sending) event.preventDefault();
      }}
      onPointerDownOutside={(event) => {
        if (sending) event.preventDefault();
      }}
    >
      <DialogHeader>
        <DialogTitle>Open pull request</DialogTitle>
        <DialogDescription>
          Your changes go to a new branch. Nothing is merged for you.
        </DialogDescription>
      </DialogHeader>
      {draft && (
        <PullRequestForm
          draft={draft}
          error={error}
          sending={sending}
          onClose={onClose}
          onSubmit={onSubmit}
        />
      )}
    </DialogContent>
  </Dialog>
);

// Mounted with the draft, so its state starts from it.
const PullRequestForm = ({
  draft,
  error,
  sending,
  onClose,
  onSubmit,
}: {
  draft: PullRequestDraft;
  error: string | null;
  sending: boolean;
  onClose: () => void;
  onSubmit: (value: PullRequestDraft) => void;
}) => {
  const [title, setTitle] = useState(draft.title);
  const [body, setBody] = useState(draft.body);

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!sending) onSubmit({ ...draft, title: title.trim(), body });
      }}
    >
      <Field>
        <FieldLabel htmlFor="pull-request-title">Title</FieldLabel>
        <Input
          id="pull-request-title"
          value={title}
          maxLength={PR_TITLE_MAX}
          required
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="pull-request-body">Description</FieldLabel>
        <Textarea
          id="pull-request-body"
          value={body}
          maxLength={PR_BODY_MAX}
          rows={10}
          className="max-h-[40dvh] font-mono text-xs"
          aria-describedby="pull-request-body-hint"
          onChange={(event) => setBody(event.target.value)}
        />
        <FieldDescription id="pull-request-body-hint">
          Leave empty to use the generated description
        </FieldDescription>
      </Field>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
          Cancel
        </Button>
        {/* aria-disabled while sending: a disabled button would drop the keyboard, also when the send fails. */}
        <Button type="submit" disabled={!title.trim()} aria-disabled={sending} className={WAITS}>
          {sending ? "Sending..." : "Create pull request"}
        </Button>
      </DialogFooter>
    </form>
  );
};
