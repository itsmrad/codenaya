import { ArrowDownIcon } from "lucide-react";
import { type RefObject, useCallback, useEffect, useState } from "react";

import { MessageAction } from "@/components/ai-elements/message";
import { isMacPlatform } from "@/lib/hooks/use-is-mac";
import { isFindKey } from "@/lib/shortcuts";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { ChatMessage } from "../hooks/use-conversations";
import { useChatStore } from "../store/use-chat-store";
import { useTranscriptScroll } from "../transcript-scroll";
import { JumpToMessage } from "./jump-to-message";
import { TranscriptFind } from "./transcript-find";

/**
 * Finds text in a chat, goes to a message picked in the search, and back to the newest
 * one from further up. Takes no room of its own. Inside `<Conversation>`, and keyed by the chat, so a jump in one chat holds
 * nothing in the next.
 */
export const TranscriptTools = ({
  conversationId,
  messages,
  panelRef,
}: {
  conversationId: Id<"conversations"> | null;
  messages: ChatMessage[] | undefined;
  /** The whole chat panel: the shortcut for Find works in all of it. */
  panelRef: RefObject<HTMLElement | null>;
}) => {
  const { scrollTo, scrollToEnd, isAtEnd } = useTranscriptScroll();
  const [finding, setFinding] = useState(false);
  const closeFind = useCallback(() => setFinding(false), []);

  // For the button in the chat's header, and on a phone the one in the project menu.
  const hasMessages = Boolean(messages?.length);
  useEffect(() => {
    if (!hasMessages) return;
    const openFind = () => setFinding(true);
    useChatStore.setState({ openFind });
    return () => useChatStore.setState((state) => (state.openFind === openFind ? { openFind: null } : state));
  }, [hasMessages]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel || !isFindKey(event, isMacPlatform())) return;
      // Elsewhere the browser's own search is meant. Reading leaves the focus on the page, so there the pointer says where.
      const active = document.activeElement;
      if (!panel.contains(active) && !((!active || active === document.body) && panel.matches(":hover"))) return;
      event.preventDefault();
      setFinding(true);
      panel.querySelector<HTMLInputElement>("[role=search] input")?.select();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [panelRef]);

  return (
    <>
      <JumpToMessage conversationId={conversationId} loaded={messages !== undefined} scrollTo={scrollTo} />
      {hasMessages && !isAtEnd && (
        <MessageAction
          label="Go to the newest message"
          tooltip="Newest message"
          variant="outline"
          onClick={(event) => {
            scrollToEnd();
            // The button goes away: from the keyboard, on to the message box. Not after a tap, which would open a phone's keyboard.
            if (event.detail === 0) panelRef.current?.querySelector("textarea")?.focus({ preventScroll: true });
          }}
          className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-popover text-popover-foreground shadow-md dark:bg-popover max-md:size-11 pointer-coarse:size-11"
        >
          <ArrowDownIcon className="size-4" />
        </MessageAction>
      )}
      {finding && <TranscriptFind scrollTo={scrollTo} onClose={closeFind} />}
    </>
  );
};
