"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { useStickToBottomContext } from "use-stick-to-bottom";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useChatStore } from "../store/use-chat-store";
import type { useTranscriptScroll } from "../transcript-scroll";

/**
 * Scrolls the open chat to the message picked in the search, once its messages
 * are drawn. Renders nothing.
 */
export const JumpToMessage = ({
  conversationId,
  loaded,
  scrollTo,
}: {
  conversationId: Id<"conversations"> | null;
  loaded: boolean;
  scrollTo: ReturnType<typeof useTranscriptScroll>["scrollTo"];
}) => {
  const target = useChatStore((state) => state.jumpTarget);
  const setJumpTarget = useChatStore((state) => state.setJumpTarget);
  const { scrollRef } = useStickToBottomContext();

  useEffect(() => {
    if (!loaded || !target || target.conversationId !== conversationId) return;
    setJumpTarget(null);
    const message = scrollRef.current?.querySelector(`[data-message-id="${target.messageId}"]`);
    if (!message) {
      toast.info("That message is too far back to show. The chat shows its newest messages.");
      return;
    }
    scrollTo(message);
    message.animate?.([{ backgroundColor: "var(--accent)" }, { backgroundColor: "transparent" }], 2000);
  }, [target, conversationId, loaded, setJumpTarget, scrollRef, scrollTo]);

  return null;
};
