import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { MessageAction } from "@/components/ai-elements/message";
import { Input } from "@/components/ui/input";

import { findInTranscript, MAX_MATCHES } from "../find-in-transcript";
import type { useTranscriptScroll } from "../transcript-scroll";

/** The bar covers the top of the chat, so a match goes below it. */
const BELOW_BAR_PX = 72;
/** A run writes many times a second. */
const SEARCH_AGAIN_MS = 250;

/** Named in globals.css. A browser without them shows none, and find still moves to each match. */
export const paint = (name: string, ranges: Range[]) => {
  if (typeof Highlight === "undefined") return;
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
  else CSS.highlights.delete(name);
};

/** Opens an attached file or a long request cut short, and scrolls a long file, wide code or a wide table, until the match shows. */
const uncover = (match: Range) => {
  const fold = match.startContainer.parentElement?.closest<HTMLDetailsElement>("details:not([open])");
  if (fold) fold.open = true;
  const text = match.startContainer.parentElement?.closest<HTMLElement>("[data-message-text]");
  if (!text) return;
  if (match.getBoundingClientRect().bottom > text.getBoundingClientRect().bottom) {
    const more = text.parentElement?.querySelector<HTMLElement>(":scope > button[aria-expanded=false]");
    if (more) flushSync(() => more.click());
  }
  for (let box = match.startContainer.parentElement; box && box !== text; box = box.parentElement) {
    if (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight) continue;
    const { left, right, top, bottom } = box.getBoundingClientRect();
    const at = match.getBoundingClientRect();
    if (at.top < top || at.bottom > bottom) box.scrollTop += at.top - top - box.clientHeight / 4;
    if (at.left < left || at.right > right) box.scrollLeft += at.left - left - box.clientWidth / 4;
  }
};

/** The bar that finds text in the open chat. Mounted while it is open. */
export const TranscriptFind = ({
  scrollTo,
  onClose,
}: Pick<ReturnType<typeof useTranscriptScroll>, "scrollTo"> & { onClose: () => void }) => {
  const { scrollRef } = useStickToBottomContext();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Range[]>([]);
  const [current, setCurrent] = useState(0);

  const find = useCallback(
    (text: string) => (scrollRef.current ? findInTranscript(scrollRef.current, text) : []),
    [scrollRef],
  );

  const show = (found: Range[], index: number) => {
    setCurrent(index);
    const match = found[index];
    if (!match) return;
    uncover(match);
    scrollTo(match, BELOW_BAR_PX);
  };

  const search = (text: string) => {
    setQuery(text);
    const found = find(text);
    setMatches(found);
    // On from the match shown, or else from the top of the view. At the end of the chat that may leave only what is above.
    const from = matches[current]?.startContainer.isConnected ? matches[current] : null;
    const top = scrollRef.current?.getBoundingClientRect().top ?? 0;
    const below = found.findIndex((match) =>
      from ? match.compareBoundaryPoints(Range.START_TO_START, from) >= 0 : match.getBoundingClientRect().top >= top,
    );
    show(found, below < 0 ? found.length - 1 : below);
  };

  const step = (by: 1 | -1) => {
    // The page may have changed since the last search.
    const found = find(query);
    setMatches(found);
    if (found.length) show(found, (Math.min(current, found.length - 1) + by + found.length) % found.length);
  };

  // A run writes on, and what it writes replaces text that was marked.
  useEffect(() => {
    if (!query || !scrollRef.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        const found = find(query);
        setMatches(found);
        setCurrent((index) => Math.max(0, Math.min(index, found.length - 1)));
      }, SEARCH_AGAIN_MS);
    });
    observer.observe(scrollRef.current, { childList: true, characterData: true, subtree: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [find, query, scrollRef]);

  useEffect(() => {
    paint("chat-find", matches);
    paint("chat-find-current", matches.slice(current, current + 1));
  }, [matches, current]);
  useEffect(
    () => () => {
      paint("chat-find", []);
      paint("chat-find-current", []);
    },
    [],
  );

  // Back to where the reader was typing or pressed the button.
  useEffect(() => {
    const before = document.activeElement;
    input.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const total = matches.length === MAX_MATCHES ? `${MAX_MATCHES}+` : matches.length;
  return (
    <div
      role="search"
      aria-label="Find in this chat"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          // Otherwise it also counts toward stopping the run.
          event.preventDefault();
          onClose();
        } else if (event.key === "Enter" && event.target === input.current) {
          event.preventDefault();
          step(event.shiftKey ? -1 : 1);
        }
      }}
      className="absolute top-2 right-2 left-2 z-10 ml-auto flex max-w-90 items-center gap-1 rounded-lg border bg-popover p-1.5 pl-2 text-popover-foreground shadow-md"
    >
      <Input
        ref={input}
        value={query}
        onChange={(event) => search(event.target.value)}
        aria-label="Find in this chat"
        placeholder="Find in this chat"
        autoComplete="off"
        spellCheck={false}
        className="h-8 flex-1"
      />
      <span role="status" className="shrink-0 px-1 text-xs text-muted-foreground tabular-nums">
        {query.trim() && (matches.length ? `${current + 1} of ${total}` : "No matches")}
      </span>
      <MessageAction label="Previous match" tooltip="Previous match" aria-disabled={!matches.length} onClick={() => step(-1)} className="aria-disabled:opacity-50">
        <ChevronUpIcon className="size-4" />
      </MessageAction>
      <MessageAction label="Next match" tooltip="Next match" aria-disabled={!matches.length} onClick={() => step(1)} className="aria-disabled:opacity-50">
        <ChevronDownIcon className="size-4" />
      </MessageAction>
      <MessageAction label="Close find" tooltip="Close" onClick={onClose}>
        <XIcon className="size-4" />
      </MessageAction>
    </div>
  );
};
