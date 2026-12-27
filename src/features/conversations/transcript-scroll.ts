import { useCallback, useEffect, useRef } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";

/** Space kept above what was jumped to: the transcript's own padding at the top. */
const TOP_GAP_PX = 22;

/** What a reader does to move the transcript, as opposed to what this code or the library does. */
const READER_INPUT = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/** Through the library's state, which then doesn't take the move for the reader's. */
const moveBy = (state: ReturnType<typeof useStickToBottomContext>["state"], pixels: number) => {
  state.scrollTop += pixels;
};

/**
 * Keeps the chat at its end when its own box gets taller: the browser then
 * scrolls it back, which the library takes for the reader scrolling up. It
 * ignores that only while the messages change size, so this says they do.
 * When the box gets shorter, as above a question, nobody scrolls: this does,
 * by no more than that. New messages are the library's to glide to.
 */
const keepEndOnOwnResize = (state: ReturnType<typeof useStickToBottomContext>["state"], scroller: Element) => {
  let height = scroller.clientHeight;
  const observer = new ResizeObserver(() => {
    const shorterBy = height - scroller.clientHeight;
    height = scroller.clientHeight;
    state.resizeDifference ||= 1;
    // As the library does: the scroll event may come a frame later, and is looked at after a timeout.
    requestAnimationFrame(() => setTimeout(() => (state.resizeDifference = 0), 1));
    // A scroll under way finds the new end by itself.
    const left = state.scrollDifference;
    if (state.isAtBottom && !state.animation && left > 0 && left <= shorterBy + 1) moveBy(state, left);
  });
  observer.observe(scroller);
  return () => observer.disconnect();
};

/**
 * Moves the chat to a place and keeps it there while a run writes on. Only
 * inside `<Conversation>`, whose auto-scroll would otherwise take the view back.
 */
export const useTranscriptScroll = () => {
  const { state, stopScroll, scrollRef, scrollToBottom, escapedFromLock, isAtBottom } = useStickToBottomContext();
  /** Jumped, and not moved by the reader since. */
  const held = useRef(false);

  useEffect(() => {
    const scroller = scrollRef.current;
    const release = () => {
      held.current = false;
    };
    for (const type of READER_INPUT) scroller?.addEventListener(type, release, { passive: true });
    return () => {
      for (const type of READER_INPUT) scroller?.removeEventListener(type, release);
    };
  }, [scrollRef]);

  useEffect(() => (scrollRef.current ? keepEndOnOwnResize(state, scrollRef.current) : undefined), [state, scrollRef]);

  // The library follows again when the transcript gets shorter near its end, as when a step's line goes away.
  useEffect(() => {
    if (held.current && !escapedFromLock) stopScroll();
  }, [escapedFromLock, stopScroll]);

  /** Puts a message, or a range of its text, at the top of the view, `gap` below its edge. */
  const scrollTo = useCallback(
    (target: Pick<Element, "getBoundingClientRect">, gap = TOP_GAP_PX) => {
      held.current = true;
      stopScroll();
      moveBy(state, target.getBoundingClientRect().top - (scrollRef.current?.getBoundingClientRect().top ?? 0) - gap);
    },
    [scrollRef, state, stopScroll],
  );

  /** To the newest message, and the chat follows a run again. */
  const scrollToEnd = useCallback(() => {
    held.current = false;
    void scrollToBottom();
  }, [scrollToBottom]);

  return { scrollTo, scrollToEnd, isAtEnd: isAtBottom };
};
