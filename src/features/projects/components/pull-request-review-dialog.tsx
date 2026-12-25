"use client";

import { useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { ExternalLinkIcon, LoaderIcon, RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

import type { Id } from "../../../../convex/_generated/dataModel";
import {
  COMMENT_MAX,
  MERGE_METHOD_TEXT,
  type PullComment,
  type PullRequestAction,
  type PullRequestDetails,
  type PullRequestView,
  type PullThread,
  mergeStatus,
} from "../pull-request-review";
import { type GithubAnswer, askGithub } from "../utils/ask-github";
import { GithubChecksStatus } from "./github-checks-status";
import { GithubFileChanges } from "./github-file-changes";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";

const STATE = { open: "Open", merged: "Merged", closed: "Closed" } as const;
const REVIEW = {
  approved: "Approved.",
  changes_requested: "A reviewer asked for changes.",
  review_required: "A review is needed before merging.",
} as const;
const DONE: Record<PullRequestAction["type"], string> = {
  comment: "Comment sent",
  approve: "Approved",
  merge: "Merged",
  autoMerge: "GitHub merges it once the checks pass",
  cancelAutoMerge: "It won't be merged automatically",
};

/** Does one thing on GitHub; true when it worked. */
type Act = (action: PullRequestAction) => Promise<boolean>;

const Comment = ({ comment }: { comment: PullComment }) => (
  <div className="space-y-1">
    <p className="text-muted-foreground">
      <span className="font-medium text-foreground">{comment.author}</span>
      {comment.verdict === "approved" && " approved"}
      {comment.verdict === "changes_requested" && " asked for changes"}
      {" · "}
      {formatDistanceToNow(new Date(comment.at), { addSuffix: true })}
    </p>
    {comment.body && <p className="whitespace-pre-wrap break-words leading-relaxed">{comment.body}</p>}
  </div>
);

const CommentForm = ({ label, busy, onSend }: {
  label: string;
  busy: boolean;
  onSend: (body: string) => Promise<boolean>;
}) => {
  const [body, setBody] = useState("");
  return (
    <form
      className="space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        // Kept when it fails, so nothing typed is lost.
        if (!busy && body.trim() && (await onSend(body.trim()))) setBody("");
      }}
    >
      <Textarea aria-label={label} placeholder={label} rows={2} maxLength={COMMENT_MAX} value={body}
        className="max-h-48 text-xs" onChange={(event) => setBody(event.target.value)} />
      <Button type="submit" size="sm" variant="outline" disabled={busy || !body.trim()}>Send</Button>
    </form>
  );
};

const Thread = ({ thread, busy, act }: { thread: PullThread; busy: boolean; act: Act }) => (
  <li className="space-y-3 rounded-md border p-3">
    <p className="flex items-center gap-2">
      <span className="min-w-0 truncate font-mono" title={thread.path}>{thread.path}{thread.line !== null && `:${thread.line}`}</span>
      {thread.resolved && <Badge variant="outline">Resolved</Badge>}
    </p>
    {thread.comments.map((comment) => <Comment key={comment.id} comment={comment} />)}
    {thread.more && <p className="text-muted-foreground">Later answers are on GitHub.</p>}
    {thread.replyTo !== null && (
      <CommentForm label={`Answer on ${thread.path}`} busy={busy}
        onSend={(body) => act({ type: "comment", body, replyTo: thread.replyTo! })} />
    )}
  </li>
);

const Conversation = ({ projectId, repo, pull, busy, act }: {
  projectId: Id<"projects">;
  repo: string;
  pull: PullRequestDetails;
  busy: boolean;
  act: Act;
}) => (
  <div className="space-y-5 text-xs">
    <div className="space-y-1">
      <p role="status">{mergeStatus(pull).text}</p>
      {pull.state === "open" && pull.review && <p>{REVIEW[pull.review]}</p>}
      {pull.state === "open" && pull.autoMerge && (
        <p>GitHub merges it by itself once everything required has passed. Changes you send before then are merged too.</p>
      )}
    </div>
    <GithubChecksStatus key={pull.headSha} projectId={projectId} repo={repo} sha={pull.headSha} />
    <section aria-label="Description" className="space-y-1">
      <h3 className="font-medium">Description</h3>
      <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{pull.body || "No description."}</p>
    </section>
    {pull.threads.length > 0 && (
      <section aria-label="Comments on the changes" className="space-y-2">
        <h3 className="font-medium">Comments on the changes</h3>
        <ul className="space-y-3">
          {pull.threads.map((thread) => <Thread key={thread.id} thread={thread} busy={busy} act={act} />)}
        </ul>
      </section>
    )}
    <section aria-label="Comments" className="space-y-3">
      <h3 className="font-medium">Comments</h3>
      {pull.more && <p className="text-muted-foreground">Earlier comments are on GitHub.</p>}
      {pull.comments.length === 0 && <p className="text-muted-foreground">No comments yet.</p>}
      {pull.comments.map((comment) => <Comment key={comment.id} comment={comment} />)}
      <CommentForm label="Write a comment" busy={busy} onSend={(body) => act({ type: "comment", body })} />
    </section>
  </div>
);

/** Approve and merge. Merging asks first, and names the branch. */
const Actions = ({ pull, busy, act }: { pull: PullRequestDetails; busy: boolean; act: Act }) => {
  const [confirming, setConfirming] = useState<"merge" | "autoMerge" | null>(null);
  const { headSha, base, method } = pull;
  const { can } = mergeStatus(pull);
  const commits = `${pull.commits} commit${pull.commits === 1 ? "" : "s"}`;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
      {pull.byViewer ? (
        <p className="mr-auto text-xs text-muted-foreground">You opened this one, so GitHub lets only others approve it.</p>
      ) : (
        <Button size="sm" variant="outline" className="mr-auto" disabled={busy} onClick={() => void act({ type: "approve", headSha, base })}>
          Approve
        </Button>
      )}
      {pull.canChangeAutoMerge && (
        <Button size="sm" variant="outline" disabled={busy}
          onClick={() => (pull.autoMerge ? void act({ type: "cancelAutoMerge" }) : setConfirming("autoMerge"))}>
          {pull.autoMerge ? "Don't merge automatically" : "Merge when checks pass"}
        </Button>
      )}
      <Button size="sm" disabled={busy || !can} onClick={() => setConfirming("merge")}>Merge</Button>
      <AlertDialog open={confirming !== null} onOpenChange={(open) => { if (!open) setConfirming(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">
              {confirming === "autoMerge" ? `Merge into ${base} when checks pass?` : `Merge into ${base}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === "autoMerge"
                ? `GitHub merges pull request #${pull.number} into ${base} by itself, ${MERGE_METHOD_TEXT[method]}, once everything required has passed. You can take this back until then.`
                : `The ${commits} of pull request #${pull.number} go into ${base}, ${MERGE_METHOD_TEXT[method]}. You can't undo this here.`}
              {confirming === "merge" && pull.merge === "unstable" && " Not every check has passed."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirming) void act({ type: confirming, headSha, base, method }); }}>
              {confirming === "autoMerge" ? "Merge when checks pass" : `Merge into ${base}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

/**
 * One pull request of the linked repository: its state, checks, comments and
 * changes, with a comment box, approve and merge. Full screen on phones.
 */
export const PullRequestReviewDialog = ({ projectId, number, onClose }: {
  projectId: Id<"projects">;
  /** Left out for the one last changed. */
  number?: number;
  onClose: () => void;
}) => {
  // `turn` asks again for the same one.
  const [asked, setAsked] = useState({ number, turn: 0 });
  const [answer, setAnswer] = useState<GithubAnswer<PullRequestView> | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const next = await askGithub<PullRequestView>(
        "/api/github/pull-request",
        { projectId, number: asked.number },
        "Couldn't load the pull request.",
        controller.signal,
      );
      if (!controller.signal.aborted) setAnswer(next);
    };
    void load();
    return () => controller.abort();
  }, [projectId, asked]);

  const view = answer?.data;
  const pull = view?.pull;
  const reload = (next = pull?.number ?? asked.number) => setAsked(({ turn }) => ({ number: next, turn: turn + 1 }));

  const act: Act = async (action) => {
    if (!pull) return false;
    setBusy(true);
    setActionError(null);
    const result = await askGithub("/api/github/pull-request/action", { projectId, number: pull.number, action },
      "It isn't known whether this reached GitHub. Refresh before you try again.");
    setBusy(false);
    if (result.error !== undefined) {
      setActionError(result.error);
      return false;
    }
    toast.success(action.type === "merge" ? `Merged into ${action.base}` : DONE[action.type]);
    reload();
    return true;
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 max-sm:h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0 sm:h-[min(85vh,760px)] sm:max-w-3xl">
        <DialogHeader className="border-b px-4 py-3 pr-12 text-left">
          <DialogTitle className="break-words text-base">{pull?.title ?? "Pull requests"}</DialogTitle>
          <DialogDescription className="break-words">
            {pull ? `#${pull.number} · ${STATE[pull.state]} · ${pull.author} · ${pull.branch} into ${pull.base}`
              : "Pull requests of the linked repository"}
          </DialogDescription>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {view && view.open.length > (pull?.state === "open" ? 1 : 0) && (
              <Select value={pull ? String(pull.number) : undefined} onValueChange={(value) => { setAnswer(null); reload(Number(value)); }}>
                <SelectTrigger size="sm" aria-label="Open pull requests" className="min-w-0 max-w-full text-xs">
                  <SelectValue placeholder="Open pull requests" />
                </SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-2rem)]">
                  {view.open.map((item) => (
                    <SelectItem key={item.number} value={String(item.number)} className="text-xs">
                      <span className="truncate">#{item.number} {item.title}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {pull && (
              <a href={pull.url} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Open on GitHub<ExternalLinkIcon aria-hidden="true" className="size-3" />
              </a>
            )}
            <Button size="icon-sm" variant="ghost" aria-label="Refresh" title="Refresh" onClick={() => reload()}>
              <RefreshCwIcon aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        </DialogHeader>
        {!answer && (
          <p role="status" className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
            <LoaderIcon aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />Loading from GitHub…
          </p>
        )}
        {answer?.error !== undefined && (
          <div className="p-4">
            {answer.notLinked ? <GithubNotLinkedAlert description={answer.error} />
              : <Alert variant="destructive"><AlertDescription>{answer.error}</AlertDescription></Alert>}
          </div>
        )}
        {view && !pull && (
          <p className="p-4 text-xs leading-relaxed text-muted-foreground">
            No open pull requests. Press Export, then Open pull request, to send your changes for review.
          </p>
        )}
        {pull && (
          <Tabs key={pull.number} defaultValue="conversation" className="min-h-0 flex-1">
            <TabsList className="mx-4 mt-3">
              <TabsTrigger value="conversation">Conversation</TabsTrigger>
              <TabsTrigger value="changes">Changes ({pull.changedFiles})</TabsTrigger>
            </TabsList>
            <TabsContent value="conversation" className="min-h-0 overflow-y-auto p-4">
              <Conversation projectId={projectId} repo={pull.url.split("/").slice(3, 5).join("/")} pull={pull} busy={busy} act={act} />
            </TabsContent>
            <TabsContent value="changes" className="min-h-0 overflow-y-auto p-2">
              <GithubFileChanges files={pull.files} total={pull.changedFiles} />
            </TabsContent>
          </Tabs>
        )}
        {actionError && (
          <div className="border-t p-3">
            <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>
          </div>
        )}
        {pull?.state === "open" && <Actions key={pull.number} pull={pull} busy={busy} act={act} />}
      </DialogContent>
    </Dialog>
  );
};
