"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConvexAuth, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { SIGN_IN_URL } from "@/features/auth/constants";
import { DEFAULT_CONVERSATION_TITLE } from "@/features/conversations/constants";
import { useCreateConversation } from "@/features/conversations/hooks/use-conversations";
import { appendChatDraftText, chatDraftKey } from "@/features/conversations/store/chat-drafts";
import { useChatStore } from "@/features/conversations/store/use-chat-store";
import { ReportProblemDialog } from "@/features/feedback/components/report-problem-dialog";
import { convexErrorMessage } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { commentAsPrompt, commentAsReport, MAX_COMMENT_LENGTH } from "../comment";
import { profilePath } from "../handle";
import { authRedirectUrl, showcasePath } from "../hooks/use-remix";

const PAGE_SIZE = 20;

type Comment = FunctionReturnType<typeof api.showcaseComments.list>["page"][number];

/** The comments below a showcase entry. Bodies are shown as the plain text they are. */
export const ShowcaseComments = ({
  showcaseProjectId,
  title,
}: {
  showcaseProjectId: Id<"showcaseProjects">;
  title: string;
}) => {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { results, status, loadMore } = usePaginatedQuery(
    api.showcaseComments.list,
    { showcaseProjectId },
    { initialNumItems: PAGE_SIZE },
  );
  const projectId = useQuery(api.showcaseComments.ownProject, isAuthenticated ? { showcaseProjectId } : "skip");
  const markRead = useMutation(api.showcaseComments.markRead);
  const newest = results[0]?._id;

  // A page left open in another tab hasn't been read.
  useEffect(() => {
    if (!projectId || !newest) return;
    const read = () => {
      // The badge staying is no reason to bother anyone.
      if (document.visibilityState === "visible") markRead({ showcaseProjectId }).catch(() => {});
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [projectId, newest, markRead, showcaseProjectId]);

  return (
    <section aria-labelledby="comments-heading" className="mt-10 space-y-6">
      <h2 id="comments-heading" className="text-lg font-semibold tracking-[-0.02em]">Comments</h2>
      {isAuthenticated ? (
        <CommentForm showcaseProjectId={showcaseProjectId} />
      ) : (
        !isLoading && (
          <Button variant="outline" asChild>
            <Link href={authRedirectUrl(SIGN_IN_URL, showcasePath(showcaseProjectId))}>Sign in to comment</Link>
          </Button>
        )
      )}
      {status === "LoadingFirstPage" ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : results.length === 0 && status === "Exhausted" ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {results.map((comment) => (
            <CommentRow
              key={comment._id}
              comment={comment}
              title={title}
              projectId={projectId ?? null}
              canReport={isAuthenticated && !comment.isMine}
            />
          ))}
        </ul>
      )}
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <Button variant="outline" size="sm" disabled={status === "LoadingMore"} onClick={() => loadMore(PAGE_SIZE)}>
          {status === "LoadingMore" ? "Loading..." : "Load more"}
        </Button>
      )}
    </section>
  );
};

const CommentForm = ({ showcaseProjectId }: { showcaseProjectId: Id<"showcaseProjects"> }) => {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/showcase/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ showcaseProjectId, body }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        return setError(data?.error ?? "Could not post the comment");
      }
      setBody("");
    } catch {
      setError("Could not post the comment. Check your connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={send} className="space-y-3">
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="showcase-comment">Add a comment</FieldLabel>
        <Textarea
          id="showcase-comment"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={MAX_COMMENT_LENGTH}
          readOnly={busy}
          className="max-h-60 min-h-20"
          aria-describedby="showcase-comment-note"
        />
        <FieldDescription id="showcase-comment-note" className="flex flex-wrap justify-between gap-x-4">
          <span>Everyone can read it, with your name and picture.</span>
          <span className="ml-auto">{body.length}/{MAX_COMMENT_LENGTH}</span>
        </FieldDescription>
        {error && <FieldError>{error}</FieldError>}
      </Field>
      <Button type="submit" disabled={busy || !body.trim()}>{busy ? "Posting..." : "Comment"}</Button>
    </form>
  );
};

const CommentRow = ({
  comment,
  title,
  projectId,
  canReport,
}: {
  comment: Comment;
  title: string;
  /** Only the entry's owner has it. */
  projectId: Id<"projects"> | null;
  canReport: boolean;
}) => {
  const { _id, _creationTime, body, authorName, authorHandle, authorAvatarUrl, byOwner, isMine, canDelete } = comment;
  const router = useRouter();
  const createConversation = useCreateConversation();
  const remove = useMutation(api.showcaseComments.remove);
  const [busy, setBusy] = useState(false);
  // Undefined until first opened, so the form isn't loaded before.
  const [reporting, setReporting] = useState<boolean>();
  const reportButton = useRef<HTMLButtonElement>(null);

  const run = async (work: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(convexErrorMessage(error, failure));
    } finally {
      setBusy(false);
    }
  };

  /** Puts the comment in the prompt box of a new chat. It is a stranger's text: only the owner can send it on. */
  const toPromptBox = (owned: Id<"projects">) => run(async () => {
    const conversationId = await createConversation({ projectId: owned, title: DEFAULT_CONVERSATION_TITLE });
    appendChatDraftText(chatDraftKey(owned, conversationId), commentAsPrompt(body));
    useChatStore.getState().selectConversation(owned, conversationId);
    router.push(`/projects/${owned}`);
  }, "Unable to open a chat");

  return (
    <li className="space-y-2 py-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {authorAvatarUrl && <img src={authorAvatarUrl} alt="" className="size-5 rounded-full" />}
        {authorHandle ? (
          <Link href={profilePath(authorHandle)} className="min-w-0 font-medium wrap-anywhere underline underline-offset-4">
            {authorName}
          </Link>
        ) : (
          <span className="min-w-0 font-medium wrap-anywhere">{authorName}</span>
        )}
        {byOwner && <Badge variant="secondary">Creator</Badge>}
        <span className="text-xs text-muted-foreground">{formatDistanceToNow(_creationTime, { addSuffix: true })}</span>
      </div>
      <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">{body}</p>
      <div className="-ml-2.5 flex flex-wrap gap-1">
        {projectId && !isMine && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void toPromptBox(projectId)}>
            Send to agent
          </Button>
        )}
        {canReport && (
          <Button ref={reportButton} variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setReporting(true)}>
            Report
          </Button>
        )}
        {canDelete && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={busy}>Delete</Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this comment?</AlertDialogTitle>
                <AlertDialogDescription>It is removed for everyone and can&apos;t be brought back.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: "destructive" })}
                  onClick={() => void run(() => remove({ id: _id }), "Failed to delete the comment")}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
      {reporting !== undefined && (
        <ReportProblemDialog
          open={reporting}
          onOpenChange={setReporting}
          returnFocus={() => reportButton.current?.focus()}
          initialMessage={commentAsReport({ id: _id, author: authorName, title, body })}
        />
      )}
    </li>
  );
};
