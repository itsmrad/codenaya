import { type RefObject, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ChevronDownIcon, ChevronUpIcon, SearchIcon } from "lucide-react";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { ConversationScrollButton } from "@/components/ai-elements/conversation";
import { MessageAction } from "@/components/ai-elements/message";
import { isMacPlatform } from "@/lib/hooks/use-is-mac";
import { isFindKey } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { ChatMessage } from "../hooks/use-conversations";
import { useTranscriptScroll } from "../transcript-scroll";
import { JumpToMessage } from "./jump-to-message";
import { TranscriptFind } from "./transcript-find";

const FLOATING =
  "size-8 border-border bg-background/90 shadow-sm backdrop-blur transition-opacity duration-150 dark:bg-background/90";
// 32 px to look at, 40 by 44 px to hit.
const JUMP = cn(FLOATING, "relative rounded-full before:absolute before:-inset-x-1 before:-inset-y-1.5 aria-disabled:opacity-50");

/** Offsets are fractions of a pixel, and a scroll position may be rounded. */
const ALIGNED_PX = 2;

/**
 * Moves through a chat, from under its messages. Inside `<Conversation>`, and keyed by
 * the chat, so a jump in one chat holds nothing in the next.
 */
export const TranscriptTools = ({
  conversationId,
  messages,
  panelRef,
}: {
  conversationId: Id<"conversations"> | null;
  /** Without those sent into a run: they show in its reply, and are no stops. */
  messages: ChatMessage[] | undefined;
  /** The whole chat panel: the shortcut for Find works in all of it. */
  panelRef: RefObject<HTMLElement | null>;
}) => {
  const { scrollRef, isAtBottom } = useStickToBottomContext();
  const { offsetOf, scrollTo, scrollToEnd } = useTranscriptScroll();
  const [announcement, setAnnouncement] = useState("");
  const [finding, setFinding] = useState(false);
  const closeFind = useCallback(() => setFinding(false), []);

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

  const requests = (messages ?? []).filter(({ role }) => role === "user").map(({ _id }) => _id as string);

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
      <JumpToMessage conversationId={conversationId} loaded={messages !== undefined} scrollTo={scrollTo} />
      {finding && <TranscriptFind scrollTo={scrollTo} onClose={closeFind} />}
      {/* A row under the messages, so the buttons cover no text. Kept while it is empty: a chat that starts to scroll must not lose its last line to it. */}
      <div className="flex h-10 shrink-0 items-center justify-end gap-2 px-4">
        {/* A chat that fits has nowhere to go. */}
        {!(isAtTop && isAtBottom) && (
          <>
            <MessageAction
              variant="outline"
              label="Find in this chat"
              tooltip="Find in this chat"
              onClick={() => setFinding(true)}
              // A very narrow panel has no room for it next to "Scroll to bottom"; the shortcut still works.
              className={cn(JUMP, "@max-xs:hidden")}
            >
              <SearchIcon className="size-4" />
            </MessageAction>
            {requests.length > 1 && (
              <>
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
              </>
            )}
          </>
        )}
      </div>
      <span role="status" className="sr-only">
        {announcement}
      </span>
      <ConversationScrollButton aria-label="Scroll to bottom" onClick={scrollToEnd} className={cn(FLOATING, "bottom-1")} />
    </>
  );
};
