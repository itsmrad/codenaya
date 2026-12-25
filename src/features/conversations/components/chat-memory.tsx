"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { convexErrorMessage } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { memoryCount } from "../agent-memory";
import { useConversation, useMessages } from "../hooks/use-conversations";

/** Clears the agent's memory of the chat so far, or gives all of it back. */
const useSetMemory = (conversationId: Id<"conversations">) => {
  const setFreshStart = useMutation(api.conversations.setFreshStart);
  const [saving, setSaving] = useState(false);
  const setMemory = async (fresh: boolean) => {
    setSaving(true);
    try {
      await setFreshStart({ id: conversationId, fresh });
      return true;
    } catch (error) {
      toast.error(convexErrorMessage(error, "Couldn't change the agent's memory"));
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { saving, setMemory };
};

/** Says when the agent no longer knows all of this chat, with a way to clear the rest. Nothing while it knows everything. */
export const ChatMemory = ({ conversationId }: { conversationId: Id<"conversations"> }) => {
  const messages = useMessages(conversationId);
  const conversation = useConversation(conversationId);
  const { saving, setMemory } = useSetMemory(conversationId);
  const [open, setOpen] = useState(false);
  if (!messages?.length || !conversation) return null;

  const { whole, short, total } = memoryCount(messages, conversation.contextStartsAt);
  const known = whole + short;
  if (known >= total) return null;
  const running = messages.some(({ status }) => status === "processing");
  const label = `Remembers ${known} of ${total} ${total === 1 ? "request" : "requests"}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 self-start px-2 text-xs font-normal text-muted-foreground hover:text-foreground max-md:h-11"
        >
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="The agent's memory" className="w-80 max-w-[calc(100vw-2rem)] space-y-3 text-sm">
        <p className="font-medium">{label}</p>
        <Progress value={(known / total) * 100} aria-label={label} />
        <ul className="space-y-1 text-muted-foreground">
          <li>{whole} read in full, with the replies</li>
          <li>{short} older, only how they begin</li>
          <li>{total - known} no longer known</li>
        </ul>
        <p className="text-muted-foreground">
          Clear it before you start on something else. The messages stay here to read, and your files, project notes and instructions stay as they are.
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="max-md:h-11"
          disabled={saving || running || known === 0}
          onClick={async () => {
            if (await setMemory(true)) setOpen(false);
          }}
        >
          Clear the agent&apos;s memory
        </Button>
        {running && <p className="text-xs text-muted-foreground">You can do this once the run has ended.</p>}
      </PopoverContent>
    </Popover>
  );
};

/** The line in the chat above which the agent reads nothing. */
export const MemoryDivider = ({ conversationId, disabled }: { conversationId: Id<"conversations">; disabled: boolean }) => {
  const { saving, setMemory } = useSetMemory(conversationId);
  return (
    <div role="group" aria-label="The agent's memory was cleared here" className="flex items-center gap-3 text-xs text-muted-foreground">
      <span aria-hidden className="h-px flex-1 bg-border" />
      <span>Memory cleared. The agent doesn&apos;t read what is above.</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs max-md:h-11"
        disabled={disabled || saving}
        onClick={() => void setMemory(false)}
      >
        Undo
      </Button>
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  );
};
