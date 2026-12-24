import { type RefObject, useEffect, useRef, useState } from "react";
import { QuoteIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { detectCredential } from "@/features/integrations/credential-guard";

import { asQuote } from "../quote";
import { selectedAnswerText } from "../selected-answer";
import { appendChatDraftText } from "../store/chat-drafts";

/** Until a selection counts as made: the phone's handles change it many times while they move. */
const SETTLE_MS = 200;

/** Offers to quote the part of an answer that is selected, in the message box. */
export const QuoteSelection = ({
  panelRef,
  draftKey,
}: {
  panelRef: RefObject<HTMLElement | null>;
  draftKey: string;
}) => {
  const [text, setText] = useState<string | null>(null);
  const anchor = useRef<Range>(null);

  useEffect(() => {
    let pressed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(timer);
      if (pressed) return;
      timer = setTimeout(() => {
        const selection = document.getSelection();
        const selected = panelRef.current && selectedAnswerText(panelRef.current, selection);
        if (selected) anchor.current = selection!.getRangeAt(0).cloneRange();
        setText(selected);
      }, SETTLE_MS);
    };
    const press = () => {
      pressed = true;
    };
    const release = () => {
      pressed = false;
      settle();
    };
    document.addEventListener("selectionchange", settle);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", settle);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
    };
  }, [panelRef]);

  const quote = () => {
    if (!text) return;
    setText(null);
    document.getSelection()?.removeAllRanges();
    if (detectCredential(text).detected) {
      toast.warning("This part seems to hold a password or key, so it was not quoted.");
      return;
    }
    // The line after it is free to write on.
    appendChatDraftText(draftKey, `${asQuote(text)}\n`);
    requestAnimationFrame(() => {
      const box = panelRef.current?.querySelector<HTMLTextAreaElement>("textarea[name=message]");
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  };

  return (
    <Popover open={text !== null} onOpenChange={(open) => !open && setText(null)}>
      <PopoverAnchor virtualRef={anchor as RefObject<Range>} />
      <PopoverContent
        aria-label="Selected text"
        // The phone shows its own menu above the selection.
        side="bottom"
        sideOffset={8}
        // Along with the text while the chat scrolls.
        updatePositionStrategy="always"
        className="w-auto p-1"
        // The selection stays, for copying it.
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <Button type="button" size="sm" variant="ghost" onMouseDown={(event) => event.preventDefault()} onClick={quote}>
          <QuoteIcon className="size-3.5" />
          Quote
        </Button>
      </PopoverContent>
    </Popover>
  );
};
