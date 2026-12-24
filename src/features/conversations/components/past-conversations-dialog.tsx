"use client";

import { useState } from "react";
import { formatDistanceToNow } from "date-fns";

import { Badge } from "@/components/ui/badge";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

import { useConversations, useMessageSearch } from "../hooks/use-conversations";
import { useChatStore } from "../store/use-chat-store";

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
                {conversations.map((conversation) => (
                  <CommandItem
                    key={conversation._id}
                    value={`${conversation.title}-${conversation._id}`}
                    onSelect={() => handleSelect(conversation._id)}
                  >
                    <div className="flex flex-col gap-0.5">
                      <span>{conversation.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatDistanceToNow(conversation._creationTime, {
                          addSuffix: true,
                        })}
                      </span>
                    </div>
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
    </CommandDialog>
  );
};