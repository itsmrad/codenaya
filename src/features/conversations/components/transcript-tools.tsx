import { useCallback, useState, useSyncExternalStore } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { ConversationScrollButton } from "@/components/ai-elements/conversation";
import { MessageAction } from "@/components/ai-elements/message";
import { cn } from "@/lib/utils";

import type { ChatMessage } from "../hooks/use-conversations";
import { useTranscriptScroll } from "../transcript-scroll";

const FLOATING =
  "size-8 border-border bg-background/90 shadow-sm backdrop-blur transition-opacity duration-150 dark:bg-background/90";
// 32 px to look at, 40 by 44 px to hit.
const JUMP = cn(FLOATING, "relative rounded-full before:absolute before:-inset-x-1 before:-inset-y-1.5 aria-disabled:opacity-50");

/** Offsets are fractions of a pixel, and a scroll position may be rounded. */
const ALIGNED_PX = 2;

/**
 * Moves through a chat, over its messages. Inside `<Conversation>`, and keyed by
 * the chat, so a jump in one chat holds nothing in the next.
 */
export const TranscriptTools = ({
  messages = [],
}: {
  /** Without those sent into a run: they show in its reply, and are no stops. */
  messages: ChatMessage[] | undefined;
}) => {
  const { scrollRef, isAtBottom } = useStickToBottomContext();
  const { offsetOf, scrollTo, scrollToEnd } = useTranscriptScroll();
  const [announcement, setAnnouncement] = useState("");
  const isAtTop = useSyncExternalStore(
    useCallback(
      (onChange) => {
        const scroller = scrollRef.current;
        scroller?.addEventListener("scroll", onChange, { passive: true });
        return () => scroller?.removeEventListener("scroll", onChange);
      },
      [scrollRef],
    ),
    () => (scrollRef.current?.scrollTop ?? 0) < 1,
    () => true,
  );

  const requests = messages.filter(({ role }) => role === "user").map(({ _id }) => _id as string);

  const jump = (direction: "previous" | "next") => {
    const shown = [...(scrollRef.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? [])];
    const stops = shown.filter(({ dataset }) => requests.includes(dataset.messageId!));
    const stop =
      direction === "previous"
        // A long chat loads without its oldest messages, so a reply can stand above the first request.
        ? stops.findLast((element) => offsetOf(element) < -ALIGNED_PX) ?? shown[0]
        : stops.find((element) => offsetOf(element) > ALIGNED_PX);
    if (stop) scrollTo(stop);
    else scrollToEnd();
    const index = stops.findIndex((element) => element === stop);
    setAnnouncement(
      index >= 0 ? `Request ${index + 1} of ${stops.length}` : stop ? "Start of the chat" : "End of the chat",
    );
  };

  return (
    <>
      {/* A chat that fits has nowhere to go. */}
      {requests.length > 1 && !(isAtTop && isAtBottom) && (
        <div className="absolute right-4 bottom-3 flex gap-2">
          {/* Not `disabled`, which would drop the keyboard's focus at each end. */}
          <MessageAction
            variant="outline"
            label="Previous request"
            tooltip="Previous request"
            aria-disabled={isAtTop}
            onClick={() => !isAtTop && jump("previous")}
            className={JUMP}
          >
            <ChevronUpIcon className="size-4" />
          </MessageAction>
          <MessageAction
            variant="outline"
            label="Next request"
            tooltip="Next request"
            aria-disabled={isAtBottom}
            onClick={() => !isAtBottom && jump("next")}
            className={JUMP}
          >
            <ChevronDownIcon className="size-4" />
          </MessageAction>
        </div>
      )}
      <span role="status" className="sr-only">
        {announcement}
      </span>
      <ConversationScrollButton aria-label="Scroll to bottom" onClick={scrollToEnd} className={cn(FLOATING, "bottom-3")} />
    </>
  );
};
