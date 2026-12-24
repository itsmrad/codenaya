import { type RefObject, useLayoutEffect, useMemo, useRef } from "react";

import { cn } from "@/lib/utils";

import { textMarks } from "../text-marks";
import { paint } from "./transcript-find";

/**
 * Code, bold and lists of the message, marked behind the chat's text box. The
 * box shows its own text on top, so the cursor, selection, undo, input methods
 * and screen readers work as in any text box, and this layer is only decoration.
 * `className` must give the same font, line height and padding as the box.
 *
 * The marks are ranges of one piece of text (`::highlight` in globals.css), never
 * elements: those cut the text, and Chromium and Safari then place letters and
 * break lines differently than in the box. A browser without ranges shows no marks.
 */
export const ComposerTextMarks = ({
  text,
  textareaRef,
  className,
}: {
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  className: string;
}) => {
  const layerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const pieces = useMemo(() => textMarks(text), [text]);
  const shown = pieces !== null;

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const layer = layerRef.current;
    if (!shown || !textarea || !layer) return;
    const follow = () => {
      // Without the scrollbar, so lines break at the same words. Not `clientWidth`, which is rounded.
      layer.style.right = `${textarea.offsetWidth - textarea.clientWidth}px`;
      layer.scrollTop = textarea.scrollTop;
    };
    follow();
    textarea.addEventListener("scroll", follow, { passive: true });
    const resize = new ResizeObserver(follow);
    resize.observe(textarea);
    return () => {
      textarea.removeEventListener("scroll", follow);
      resize.disconnect();
    };
    // `text`: a new line can bring the scrollbar without a new size.
  }, [shown, text, textareaRef]);

  useLayoutEffect(() => {
    const node = textRef.current?.firstChild;
    if (!pieces || !node) return;
    const code: Range[] = [];
    const bold: Range[] = [];
    let end = 0;
    for (const { text: piece, kind } of pieces) {
      const start = end;
      end += piece.length;
      if (!kind) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      (kind === "code" ? code : bold).push(range);
    }
    paint("composer-code", code);
    paint("composer-bold", bold);
    return () => {
      paint("composer-code", []);
      paint("composer-bold", []);
    };
  }, [pieces]);

  if (!shown) return null;
  return (
    <div
      ref={layerRef}
      aria-hidden
      // Chromium lets the keyboard reach whatever scrolls.
      tabIndex={-1}
      translate="no"
      data-testid="composer-text-marks"
      className={cn(
        // A scroller like the box, so a zoomed page rounds the place of both alike.
        // Never `select-none`: WebKit then marks the whole text instead of the ranges.
        "pointer-events-none select-none absolute inset-0 [scrollbar-width:none] overflow-x-hidden overflow-y-auto text-transparent forced-colors:hidden",
        // iPhones and iPads give a text box side padding of their own that can't be read, so the marks would sit beside the words.
        "supports-[-webkit-touch-callout:none]:hidden",
      )}
    >
      {/* A hair to the side: under the box's own letters, that makes the coloured ones look bolder. */}
      <div ref={textRef} className={cn("relative left-[0.4px] wrap-break-word whitespace-pre-wrap", className)}>
        {/* A last empty line counts in a text box, but not here without one more line end. */}
        {`${text}\n`}
      </div>
    </div>
  );
};
