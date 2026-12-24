"use client";

import { useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { MoreHorizontalIcon, PinIcon } from "lucide-react";
import { toast } from "sonner";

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
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { convexErrorMessage } from "@/lib/convex-error";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import {
  useArchivedConversations,
  useConversations,
  useManageConversations,
} from "../hooks/use-conversations";
import { pinnedFirst } from "../pinned-first";

type Chat = Doc<"conversations">;

const RENAME_FIELD = "chat-name";
/** As `rename` in convex/conversations.ts allows. */
const MAX_TITLE_LENGTH = 100;

/** Runs a change and shows why when it is refused. True once it is done. */
const attempt = async (change: Promise<unknown>, fallback: string) => {
  try {
    await change;
    return true;
  } catch (error) {
    toast.error(convexErrorMessage(error, fallback));
    return false;
  }
};

interface ChatRowProps {
  chat: Chat;
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
  onOpen: () => void;
  onDelete: () => void;
}

const ChatRow = ({ chat, selected, onSelectedChange, onOpen, onDelete }: ChatRowProps) => {
  const { rename, setPinned, setArchived } = useManageConversations();
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const archived = chat.archivedAt !== undefined;

  const stopRenaming = () => {
    setName(null);
    menuButton.current?.focus();
  };

  const saveName = async () => {
    if (!name?.trim() || saving) return;
    setSaving(true);
    const saved = await attempt(rename({ id: chat._id, title: name }), "Couldn't rename the chat. Try again.");
    setSaving(false);
    if (saved) stopRenaming();
  };

  return (
    <li className="flex items-center gap-3 py-2">
      <Checkbox
        checked={selected}
        onCheckedChange={(checked) => onSelectedChange(checked === true)}
        aria-label={`Select ${chat.title}`}
      />
      {name === null ? (
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-sm text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex w-full items-center gap-1.5">
            <span className="truncate" title={chat.title}>{chat.title}</span>
            {chat.pinnedAt && (
              <>
                <PinIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="sr-only">Pinned</span>
              </>
            )}
          </span>
          <span className="text-xs text-muted-foreground">
            {formatDistanceToNow(chat._creationTime, { addSuffix: true })}
          </span>
        </button>
      ) : (
        <form
          className="flex min-w-0 flex-1 items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void saveName();
          }}
        >
          <Input
            ref={field}
            name={RENAME_FIELD}
            aria-label="Chat name"
            value={name}
            maxLength={MAX_TITLE_LENGTH}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") stopRenaming();
            }}
            className="h-8"
          />
          <Button type="submit" size="sm" disabled={saving || !name.trim()}>Save</Button>
        </form>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={menuButton}
            size="icon-sm"
            variant="ghost"
            aria-label={`Actions for ${chat.title}`}
            className="text-muted-foreground hover:text-foreground"
          >
            <MoreHorizontalIcon className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            // Rename was picked: the menu holds the focus until it has closed.
            if (!field.current) return;
            event.preventDefault();
            field.current.select();
          }}
        >
          <DropdownMenuItem onSelect={() => setName(chat.title)}>Rename</DropdownMenuItem>
          {!archived && (
            <DropdownMenuItem
              onSelect={() => void attempt(
                setPinned({ id: chat._id, pinned: !chat.pinnedAt }),
                "Couldn't change the pin. Try again.",
              )}
            >
              {chat.pinnedAt ? "Unpin" : "Pin"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => void attempt(
              setArchived({ id: chat._id, archived: !archived }),
              archived ? "Couldn't restore the chat. Try again." : "Couldn't archive the chat. Try again.",
            )}
          >
            {archived ? "Restore" : "Archive"}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
};

interface ManageChatsDialogProps {
  projectId: Id<"projects">;
  onClose: () => void;
  onSelect: (conversationId: Id<"conversations">) => void;
}

/** Renames, pins, archives, restores and deletes the user's own chats of a project. Mount it to open it. */
export const ManageChatsDialog = ({ projectId, onClose, onSelect }: ManageChatsDialogProps) => {
  const chats = useConversations(projectId);
  const archivedChats = useArchivedConversations(projectId);
  const { removeMany } = useManageConversations();
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<ReadonlySet<Id<"conversations">>>(new Set());
  /** What the open confirm deletes; null while it is closed. */
  const [deleting, setDeleting] = useState<Chat[] | null>(null);

  const matches = ({ title }: Chat) => title.toLowerCase().includes(search.trim().toLowerCase());
  const active = pinnedFirst(chats ?? []).filter(matches);
  const archived = (archivedChats ?? []).filter(matches);
  const shown = [...active, ...archived];
  // Only what is on screen: a chat the search hides must not be deleted along.
  const selected = shown.filter(({ _id }) => selection.has(_id));

  const select = (ids: Id<"conversations">[], checked: boolean) =>
    setSelection((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const deleteChats = async (doomed: Chat[]) => {
    const ids = doomed.map(({ _id }) => _id);
    if (!(await attempt(removeMany({ projectId, ids }), "Couldn't delete the chats. Try again."))) return;
    select(ids, false);
    toast.success(ids.length === 1 ? "Chat deleted" : `${ids.length} chats deleted`);
  };

  const list = (rows: Chat[], label: string) => (
    <ul aria-label={label} className="divide-y">
      {rows.map((chat) => (
        <ChatRow
          key={chat._id}
          chat={chat}
          selected={selection.has(chat._id)}
          onSelectedChange={(checked) => select([chat._id], checked)}
          onOpen={() => {
            onSelect(chat._id);
            onClose();
          }}
          onDelete={() => setDeleting([chat])}
        />
      ))}
    </ul>
  );

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          onEscapeKeyDown={(event) => {
            // Esc in the name field only stops renaming.
            if (event.target instanceof HTMLInputElement && event.target.name === RENAME_FIELD) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>Manage chats</DialogTitle>
            <DialogDescription>
              Archived chats leave the list. Writing in one brings it back.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="search"
            aria-label="Search chats by name"
            placeholder="Search chats by name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {chats === undefined || archivedChats === undefined ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">Loading chats…</p>
          ) : shown.length === 0 ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">No chats found.</p>
          ) : (
            <>
              <div className="flex min-h-8 items-center gap-3">
                <Checkbox
                  aria-label="Select all"
                  checked={selected.length === shown.length ? true : selected.length > 0 ? "indeterminate" : false}
                  onCheckedChange={(checked) => select(shown.map(({ _id }) => _id), checked === true)}
                />
                <span className="flex-1 text-sm text-muted-foreground">
                  {selected.length > 0 ? `${selected.length} selected` : "Select all"}
                </span>
                {selected.length > 0 && (
                  <Button size="sm" variant="destructive" onClick={() => setDeleting(selected)}>
                    Delete selected
                  </Button>
                )}
              </div>
              {/* The padding leaves room for focus rings. */}
              <div className="-mx-1 max-h-[50dvh] overflow-y-auto px-1">
                {active.length > 0 && list(active, "Chats")}
                {archived.length > 0 && (
                  <>
                    <h3 className="pt-4 pb-1 text-xs font-medium text-muted-foreground">Archived</h3>
                    {list(archived, "Archived chats")}
                  </>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {deleting && (
        <AlertDialog open onOpenChange={(open) => !open && setDeleting(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle className="[overflow-wrap:anywhere]">
                {deleting.length === 1 ? `Delete “${deleting[0].title}”?` : `Delete ${deleting.length} chats?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                The messages and pictures are deleted for good. Your project&apos;s files and version
                history stay. This can&apos;t be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className={buttonVariants({ variant: "destructive" })}
                onClick={() => void deleteChats(deleting)}
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
};
