import { type RefObject, useLayoutEffect, useMemo, useRef } from "react";

import { cn } from "@/lib/utils";

import { type TextMark, textMarks } from "../text-marks";

/**
 * Only paint that takes no room: another font, weight or padding would move the
 * letters away from the ones in the box. The outline makes a letter look bolder.
 */
const LOOK: Record<NonNullable<TextMark["kind"]>, string> = {
  code: "rounded-[3px] bg-muted box-decoration-clone shadow-[0_0_0_2px_var(--muted)]",
  bold: "[-webkit-text-stroke:0.6px_var(--foreground)]",
  list: "[-webkit-text-stroke:0.6px_var(--foreground)]",
};

/**
 * Code, bold and lists of the message, marked behind the chat's text box. The
 * box shows its own text on top, so the cursor, selection, undo, input methods
 * and screen readers work as in any text box, and this layer is only decoration.
 * `className` must give the same font, line height and padding as the box.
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
  const pieces = useMemo(() => textMarks(text), [text]);
  const shown = pieces !== null;

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const layer = layerRef.current;
    if (!shown || !textarea || !layer) return;
    const follow = () => {
      // Without the scrollbar, so lines break at the same words.
      layer.style.width = `${textarea.clientWidth}px`;
      layer.style.height = `${textarea.clientHeight}px`;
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

  if (!pieces) return null;
  return (
    <div
      ref={layerRef}
      aria-hidden
      translate="no"
      data-testid="composer-text-marks"
      className={cn(
        "pointer-events-none absolute top-0 left-0 overflow-hidden text-transparent wrap-break-word whitespace-pre-wrap select-none forced-colors:hidden",
        // iPhones and iPads give a text box side padding of their own that can't be read, so the marks would sit beside the words.
        "supports-[-webkit-touch-callout:none]:hidden",
        className,
      )}
    >
      {pieces.map(({ text: piece, kind }, index) => (
        <span key={index} className={kind && LOOK[kind]}>{piece}</span>
      ))}
      {/* A last empty line counts in a text box, but not here without this. */}
      {"\n"}
    </div>
  );
};
