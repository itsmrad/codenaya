"use client";

import { type FormEvent, useId, useMemo, useState } from "react";
import { ChevronRightIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  useChatSendBlock,
  useQueueChatMessage,
} from "@/features/conversations/hooks/use-queue-chat-message";
import { detectCredential } from "@/features/integrations/credential-guard";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import { isSecretPath } from "../../../../convex/secretFiles";
import { useCommentStates } from "../hooks/use-comment-states";
import {
  type LineComment,
  type LineRange,
  MAX_LINE_COMMENT_LENGTH,
  MAX_LINE_COMMENTS,
  MAX_QUOTE_LENGTH,
  commentsMessage,
  linesLabel,
  quoteLines,
} from "../line-comments";
import { toLf } from "../line-endings";
import { useLineCommentsStore } from "../store/use-line-comments";

/** Lines picked for a comment, in the text the user was looking at. */
export interface CommentTarget extends LineRange {
  path: string;
  content: string;
}

const CommentForm = ({
  projectId,
  target,
  onClose,
}: {
  projectId: Id<"projects">;
  target: CommentTarget;
  onClose: () => void;
}) => {
  const id = useId();
  const add = useLineCommentsStore((state) => state.add);
  const [start, setStart] = useState(String(target.startLine));
  const [end, setEnd] = useState(String(target.endLine));
  const [text, setText] = useState("");
  const lineCount = useMemo(() => toLf(target.content).split("\n").length, [target.content]);

  const lines = { startLine: Number(start), endLine: Number(end) };
  const validLines =
    Number.isInteger(lines.startLine) &&
    Number.isInteger(lines.endLine) &&
    lines.startLine >= 1 &&
    lines.endLine >= lines.startLine &&
    lines.endLine <= lineCount;
  const quote = validLines ? quoteLines(target.content, lines) : "";
  const problem = !validLines
    ? `Choose lines from 1 to ${lineCount}, the first one first.`
    : quote.length > MAX_QUOTE_LENGTH
      ? "That is too much code for one comment. Choose fewer lines."
      : null;

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (problem || !text.trim()) return;
    if (isSecretPath(target.path)) {
      toast.error("Files that hold secrets can't be commented on.");
      return;
    }
    if (detectCredential(`${quote}\n${text}`).detected) {
      toast.error("This looks like it holds a secret, so it can't go to the chat. Take the secret out first.");
      return;
    }
    if (!add({ projectId, path: target.path, ...lines, quote, text: text.trim() })) {
      toast.error(`You can collect ${MAX_LINE_COMMENTS} comments. Send or remove some first.`);
      return;
    }
    onClose();
  };

  return (
    <form onSubmit={save} className="grid min-w-0 gap-4">
      <DialogHeader>
        <DialogTitle>Comment on lines</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          <span className="font-mono text-xs">{target.path}</span>. Comments wait in a list until you send them all to the chat.
        </DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-2">
          <Label htmlFor={`${id}-start`}>From line</Label>
          <Input
            id={`${id}-start`}
            type="number"
            min={1}
            max={lineCount}
            value={start}
            onChange={(event) => setStart(event.target.value)}
            aria-invalid={problem !== null}
            aria-describedby={problem ? `${id}-problem` : undefined}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-end`}>To line</Label>
          <Input
            id={`${id}-end`}
            type="number"
            min={1}
            max={lineCount}
            value={end}
            onChange={(event) => setEnd(event.target.value)}
            aria-invalid={problem !== null}
            aria-describedby={problem ? `${id}-problem` : undefined}
          />
        </div>
      </div>
      {problem ? (
        <p id={`${id}-problem`} role="alert" className="text-sm text-destructive">{problem}</p>
      ) : (
        <pre aria-label="Selected code" tabIndex={0} className="max-h-40 overflow-auto rounded-md bg-muted p-3 font-mono text-xs/5 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {quote}
        </pre>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-text`}>Comment</Label>
        <Textarea
          id={`${id}-text`}
          autoFocus
          value={text}
          maxLength={MAX_LINE_COMMENT_LENGTH}
          onChange={(event) => setText(event.target.value)}
          placeholder="What should change here?"
          className="max-h-60 min-h-20"
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={problem !== null || !text.trim()}>Add comment</Button>
      </DialogFooter>
    </form>
  );
};

const CommentsBar = ({
  projectId,
  comments,
  onSent,
}: {
  projectId: Id<"projects">;
  comments: LineComment[];
  onSent?: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const remove = useLineCommentsStore((state) => state.remove);
  const states = useCommentStates(projectId, comments);
  const queueChatMessage = useQueueChatMessage();
  const block = useChatSendBlock(projectId);
  const loading = states.some(({ state }) => state === "loading");
  const stale = states.filter(({ state }) => state === "changed" || state === "gone").length;

  const send = () => {
    const text = commentsMessage(states);
    if (text.length > MAX_PROMPT_LENGTH) {
      toast.error("These comments are too long for one message. Remove some, or comment on fewer lines.");
      return;
    }
    const ids = comments.map(({ id }) => id);
    // They leave the list only once the chat has them.
    queueChatMessage({ projectId, text, onSent: () => remove(ids) });
    toast.success("Your comments go to the chat as one message, once the agent is free.");
    onSent?.();
  };

  return (
    <section aria-label="Comments on lines" className="shrink-0 border-t bg-background text-sm">
      <div className="flex items-center gap-2 py-2 pr-3 pl-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-sm px-2 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", open && "rotate-90")}
          />
          <span className="shrink-0 font-medium">
            {comments.length} {comments.length === 1 ? "comment" : "comments"}
          </span>
          {stale > 0 && <span className="truncate text-muted-foreground">{stale} on changed code</span>}
        </button>
        <Button
          size="sm"
          className="pointer-coarse:h-11"
          disabled={loading || block !== null}
          title={block === "other-project" ? "A message to another project is waiting" : undefined}
          onClick={send}
        >
          {block === "sending" ? "Waiting to send…" : "Send to chat"}
        </Button>
      </div>
      <ul id={listId} hidden={!open} className="max-h-60 divide-y overflow-y-auto overscroll-contain border-t">
        {states.map(({ comment, state }) => {
          const where = `${comment.path}, ${linesLabel(typeof state === "string" ? comment : state)}`;
          return (
            <li key={comment.id} className="flex items-start gap-2 py-2.5 pr-3 pl-4">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{where}</p>
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{comment.text}</p>
                {(state === "changed" || state === "gone") && (
                  <p className="text-xs text-warning">
                    {state === "changed" ? "These lines have changed since." : "This file is no longer there."}
                  </p>
                )}
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove the comment on ${where}`}
                title="Remove"
                className="shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11"
                onClick={() => remove([comment.id])}
              >
                <XIcon className="size-4" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/** The project's comments on lines of code, with the dialog that adds one for `target`. */
export const LineComments = ({
  projectId,
  target,
  onTargetChange,
  onSent,
}: {
  projectId: Id<"projects">;
  target: CommentTarget | null;
  onTargetChange: (target: CommentTarget | null) => void;
  /** Runs once the message waits for the chat. */
  onSent?: () => void;
}) => {
  const all = useLineCommentsStore((state) => state.comments);
  const comments = useMemo(() => all.filter((comment) => comment.projectId === projectId), [all, projectId]);
  return (
    <>
      {comments.length > 0 && <CommentsBar projectId={projectId} comments={comments} onSent={onSent} />}
      <Dialog open={target !== null} onOpenChange={(open) => { if (!open) onTargetChange(null); }}>
        {target && (
          <DialogContent className="max-h-[85dvh] overflow-y-auto">
            <CommentForm projectId={projectId} target={target} onClose={() => onTargetChange(null)} />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
};
