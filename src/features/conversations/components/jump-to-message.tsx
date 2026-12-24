"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { useStickToBottomContext } from "use-stick-to-bottom";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useChatStore } from "../store/use-chat-store";

/**
 * Scrolls the open chat to the message picked in the search, once its messages
 * are drawn. Renders nothing; inside `Conversation`, whose scroll it stops.
 */
export const JumpToMessage = ({
  conversationId,
  loaded,
}: {
  conversationId: Id<"conversations"> | null;
  loaded: boolean;
}) => {
  const target = useChatStore((state) => state.jumpTarget);
  const setJumpTarget = useChatStore((state) => state.setJumpTarget);
  const { stopScroll } = useStickToBottomContext();

  useEffect(() => {
    if (!loaded || !target || target.conversationId !== conversationId) return;
    setJumpTarget(null);
    const message = document.getElementById(target.messageId);
    if (!message) {
      toast.info("That message is too far back to show. The chat shows its newest messages.");
      return;
    }
    // Else the chat keeps following its end.
    stopScroll();
    message.scrollIntoView({ block: "start" });
    message.animate?.([{ backgroundColor: "var(--accent)" }, { backgroundColor: "transparent" }], 2000);
  }, [target, conversationId, loaded, setJumpTarget, stopScroll]);

  return null;
};
