"use client";

import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { PinIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

import { useConversations, useMessageSearch } from "../hooks/use-conversations";
import { pinnedFirst } from "../pinned-first";
import { useChatStore } from "../store/use-chat-store";
import { ManageChatsDialog } from "./manage-chats-dialog";

import { Id } from "../../../../convex/_generated/dataModel";

interface PastConversationsDialogProps {
  projectId: Id<"projects">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (conversationId: Id<"conversations">) => void;
};

export const PastConversationsDialog = ({
  projectId,
  open,
  onOpenChange,
  onSelect,
}: PastConversationsDialogProps) => {
  const conversations = useConversations(projectId);
  const [managing, setManaging] = useState(false);
  const [search, setSearch] = useState("");
  const hits = useMessageSearch(projectId, search);
  const setJumpTarget = useChatStore((state) => state.setJumpTarget);

  const handleOpenChange = (open: boolean) => {
    if (!open) setSearch("");
    onOpenChange(open);
  };

  const handleSelect = (conversationId: Id<"conversations">) => {
    onSelect(conversationId);
    handleOpenChange(false);
  };

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={handleOpenChange}
        title="Past Conversations"
        description="Search the titles and messages of past conversations, and open one"
      >
        <CommandInput placeholder="Search titles and messages..." value={search} onValueChange={setSearch} />
        <CommandList>
          {conversations === undefined ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">
              Loading conversations…
            </p>
          ) : (
            <>
              {hits !== undefined && !hits?.length && <CommandEmpty>No conversations found.</CommandEmpty>}
              {/* Its own box: the list moves the best matching group to the end of its parent. */}
              <div>
                <CommandGroup heading="Conversations">
                  {pinnedFirst(conversations).map((conversation) => (
                    <CommandItem
                      key={conversation._id}
                      value={`${conversation.title}-${conversation._id}`}
                      onSelect={() => handleSelect(conversation._id)}
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span>{conversation.title}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatDistanceToNow(conversation._creationTime, {
                            addSuffix: true,
                          })}
                        </span>
                      </div>
                      {conversation.pinnedAt && (
                        <>
                          <PinIcon aria-hidden="true" className="size-4!" />
                          <span className="sr-only">Pinned</span>
                        </>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </div>
              {hits === undefined && (
                <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
                  Searching messages…
                </p>
              )}
              {hits && hits.length > 0 && (
                // The server matched these, so the list's own filter must not hide them.
                <CommandGroup heading="In messages" forceMount>
                  {hits.map((hit) => (
                    <CommandItem
                      key={hit.messageId}
                      value={hit.messageId}
                      forceMount
                      onSelect={() => {
                        setJumpTarget({ conversationId: hit.conversationId, messageId: hit.shownIn });
                        handleSelect(hit.conversationId);
                      }}
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="line-clamp-2 [overflow-wrap:anywhere]">{hit.snippet}</span>
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="truncate">
                            {hit.role === "user" ? "You" : "Agent"} in {hit.title},{" "}
                            {formatDistanceToNow(hit.createdAt, { addSuffix: true })}
                          </span>
                          {hit.archived && <Badge variant="secondary">Archived</Badge>}
                        </span>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </>
          )}
        </CommandList>
        {/* The command list takes Enter for its highlighted chat. */}
        <div className="flex justify-end border-t p-2" onKeyDown={(event) => event.stopPropagation()}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setManaging(true);
              handleOpenChange(false);
            }}
          >
            Manage chats
          </Button>
        </div>
      </CommandDialog>
      {managing && (
        <ManageChatsDialog
          projectId={projectId}
          onClose={() => setManaging(false)}
          onSelect={onSelect}
        />
      )}
    </>
  );
};
