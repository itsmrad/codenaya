import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, FileTextIcon, ListEndIcon, ListPlusIcon, MoreHorizontalIcon, PencilIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { getAppError } from "@/lib/convex-error";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import { splitAttached } from "../attached-documents";
import { type QueuedMessage, sendQueuedNow, useQueueActions } from "../hooks/use-message-queue";
import { userMessageBlocks } from "../user-message";
import { AttachedNames } from "./attached-names";
import { ROW, ROW_BUTTON, ROW_ICON_BUTTON } from "./composer-tray";

const failed = (error: unknown) =>
  toast.error(getAppError(error)?.message ?? "Couldn't change the queue. Try again in a moment.");

const count = (n: number, noun: string) => (n ? `${n} ${noun}${n === 1 ? "" : "s"}` : null);

/** What it carries besides its text. */
const extras = ({ imageCount, elementCount, mode }: QueuedMessage) =>
  [mode === "plan" ? "Plan" : mode === "swarm" ? "Swarm" : null, count(imageCount, "image"), count(elementCount, "element")]
    .filter(Boolean)
    .join(", ");

/** A message on one line: its files by name, then the rest. */
const MessageLine = ({ content }: { content: string }) => {
  const blocks = userMessageBlocks(content);
  const files = blocks.flatMap((block) => (block.kind === "file" ? [block.name] : [])).join(", ");
  const text = files ? blocks.flatMap((block) => (block.kind === "file" ? [] : [block.text])).join(" ") : content;
  return (
    <>
      {files && (
        <span className={cn("flex min-w-0 items-center gap-1 text-muted-foreground", text && "max-w-1/2 shrink-0")}>
          <FileTextIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate" title={files}>{files}</span>
        </span>
      )}
      {text && <span className="min-w-0 truncate" title={text}>{text}</span>}
    </>
  );
};

/** The messages that wait for the run or the import to end, or for the run's next step (ADR 0020), above the composer. */
export const MessageQueueList = ({
  conversationId,
  queue,
  adding,
  running,
  elsewhere,
  importing,
  byBot,
  onStopBot,
  onLostEdit,
  onDone,
}: {
  conversationId: Id<"conversations"> | null;
  queue: QueuedMessage[];
  /** A message on its way into the queue. */
  adding?: string;
  /** A run is going in the project, in this chat or another, or it is being imported. */
  running: boolean;
  /** That run is in another chat, so nothing here shows it. */
  elsewhere: boolean;
  /** The project's files are still being copied in: said here before anything waits, so people know they can write. */
  importing: boolean;
  /** That run is a bot's. */
  byBot: boolean;
  onStopBot: () => Promise<void>;
  /** The text of an unsaved edit that closed by itself: its message left the queue, or (`waiting`) only the list closed. */
  onLostEdit: (text: string, waiting: boolean) => void;
  /** Focus goes back to the message box: the button pressed is gone. */
  onDone: () => void;
}) => {
  const actions = useQueueActions();
  const [editing, setEditing] = useState<Id<"queuedMessages"> | null>(null);
  const [starting, setStarting] = useState<Id<"queuedMessages"> | null>(null);
  const [stoppingBot, setStoppingBot] = useState(false);
  // A layout effect, so it is up to date when a removed row's cleanup reads it.
  const latest = useRef(queue);
  useLayoutEffect(() => {
    latest.current = queue;
  }, [queue]);
  // Those come first in the list.
  const steers = queue.filter(({ steer }) => steer).length;
  const after = queue.length - steers;
  const paused = queue.find((message) => message.paused)?.paused;
  const any = queue.length > 0 || adding !== undefined;
  const reason =
    paused ??
    (importing
      ? any ? "Starts when the import is done." : "What you send now starts when it is done."
      : elsewhere ? (byBot ? "Waiting for a bot to finish." : "Waiting for the run in another chat.") : undefined);

  const sendNow = async (id: Id<"queuedMessages">) => {
    setStarting(id);
    const error = await sendQueuedNow(id);
    setStarting(null);
    if (error) toast.error(error);
    else onDone();
  };

  const stopBot = async () => {
    setStoppingBot(true);
    await onStopBot();
    setStoppingBot(false);
  };

  if (!any && !importing) return null;

  return (
    <section aria-label="Waiting messages">
      <div className={cn(ROW, after < 2 && !reason && "sr-only")}>
        <p role="status" className="min-w-0 flex-1 py-1">
          <span className="font-medium">
            {paused
              ? "Queue paused."
              : !any
                ? "Importing your project."
                // One on its way counts, so this never says "0 queued".
                : [steers && `${steers} added to this work`, (after || !steers) && `${after || 1} queued`].filter(Boolean).join(", ") + (reason ? "." : "")}
          </span>
          {reason && <span className="text-muted-foreground"> {reason}</span>}
        </p>
        {elsewhere && byBot && !paused && !importing && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={ROW_BUTTON}
            disabled={stoppingBot}
            onClick={() => void stopBot()}
          >
            {stoppingBot ? "Stopping…" : "Stop bot"}
          </Button>
        )}
        {after > 1 && conversationId && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={ROW_BUTTON}
            onClick={() => actions.combine({ conversationId }).then(onDone, failed)}
          >
            Combine into one
          </Button>
        )}
      </div>
      <ol className="max-h-60 divide-y divide-border overflow-y-auto overscroll-contain">
        {queue.map((message, index) =>
          editing === message._id ? (
            <li key={message._id}>
              <EditRow
                content={message.content}
                onSave={(content) => actions.update({ id: message._id, content })}
                onClose={() => {
                  setEditing(null);
                  onDone();
                }}
                onLost={(text) => onLostEdit(text, latest.current.some(({ _id }) => _id === message._id))}
              />
            </li>
          ) : (
            <li key={message._id} className={cn(ROW, message.paused && "flex-wrap gap-y-0")}>
              {message.steer ? (
                <ListPlusIcon className="size-4 shrink-0 text-brand" aria-hidden />
              ) : (
                <ListEndIcon className="size-4 shrink-0 text-brand" aria-hidden />
              )}
              <span className="flex min-w-24 flex-1 items-center gap-2">
                <MessageLine content={message.content} />
                {extras(message) && <span className="shrink-0 text-xs text-muted-foreground">{extras(message)}</span>}
                {message.steer && <span className="shrink-0 text-xs text-muted-foreground">Read at the next step</span>}
              </span>
              {/* On its own line, or the text shrinks to a letter on a phone. */}
              <span className={cn("flex shrink-0 items-center", message.paused && "w-full justify-end")}>
                {message.paused && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={cn(ROW_BUTTON, "mr-1 bg-card dark:bg-card")}
                    disabled={starting !== null}
                    onClick={() => void sendNow(message._id)}
                  >
                    {running ? "Keep queued" : starting === message._id ? "Sending…" : "Send now"}
                  </Button>
                )}
                {after > 1 && !message.steer && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label="Move queued message"
                        title="Move"
                        className={ROW_ICON_BUTTON}
                      >
                        <MoreHorizontalIcon className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        disabled={index === steers}
                        onSelect={() => void actions.move({ id: message._id, direction: "up" }).catch(failed)}
                      >
                        <ArrowUpIcon /> Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={index === queue.length - 1}
                        onSelect={() => void actions.move({ id: message._id, direction: "down" }).catch(failed)}
                      >
                        <ArrowDownIcon /> Move down
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Edit queued message"
                  title="Edit"
                  className={ROW_ICON_BUTTON}
                  onClick={() => setEditing(message._id)}
                >
                  <PencilIcon className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Remove queued message"
                  title="Remove"
                  className={ROW_ICON_BUTTON}
                  onClick={() => actions.remove({ id: message._id }).then(onDone, failed)}
                >
                  <XIcon className="size-4" />
                </Button>
              </span>
            </li>
          ),
        )}
        {adding && (
          <li className={cn(ROW, "text-muted-foreground")}>
            <ListEndIcon className="size-4 shrink-0" aria-hidden />
            <span className="flex min-w-0 flex-1 items-center gap-2"><MessageLine content={adding} /></span>
          </li>
        )}
      </ol>
    </section>
  );
};

/** Its message can start at any moment, or the chat close: then the changed text goes to `onLost`. */
const EditRow = ({
  content,
  onSave,
  onClose,
  onLost,
}: {
  content: string;
  onSave: (content: string) => Promise<unknown>;
  onClose: () => void;
  onLost: (text: string) => void;
}) => {
  const [{ names, words, join }] = useState(() => splitAttached(content));
  const [text, setText] = useState(words);
  const [saving, setSaving] = useState(false);
  const unsaved = useRef<string | null>(null);
  const lost = useRef(onLost);
  useEffect(() => {
    unsaved.current = text !== words ? join(text) : null;
    lost.current = onLost;
  });
  useEffect(() => () => {
    if (unsaved.current) lost.current(unsaved.current);
  }, []);

  const close = () => {
    unsaved.current = null;
    onClose();
  };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(join(text));
      close();
    } catch (error) {
      failed(error);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 p-2">
      <AttachedNames names={names} />
      <Textarea
        autoFocus
        aria-label="Edit queued message"
        className="max-h-40 min-h-16 bg-card text-base md:text-sm pointer-coarse:text-base"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void save();
          }
          // Handled here, so it is not a first Esc for stopping the run.
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
      />
      <div className="flex justify-end gap-1">
        <Button type="button" size="sm" variant="ghost" className={ROW_BUTTON} onClick={close}>
          Cancel
        </Button>
        <Button type="button" size="sm" className={ROW_BUTTON} disabled={saving} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
};
