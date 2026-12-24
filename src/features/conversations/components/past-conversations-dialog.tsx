"use client";

import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { PinIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

import { useConversations } from "../hooks/use-conversations";
import { pinnedFirst } from "../pinned-first";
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

  const handleSelect = (conversationId: Id<"conversations">) => {
    onSelect(conversationId);
    onOpenChange(false);
  };

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Past Conversations"
        description="Search and select a past conversation"
      >
        <CommandInput placeholder="Search conversations..." />
        <CommandList>
          {conversations === undefined ? (
            <p role="status" className="py-6 text-center text-sm text-muted-foreground">
              Loading conversations…
            </p>
          ) : (
            <>
              <CommandEmpty>No conversations found.</CommandEmpty>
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
              onOpenChange(false);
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
