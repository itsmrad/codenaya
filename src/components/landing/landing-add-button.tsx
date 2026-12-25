"use client";

import { useRef, useState } from "react";
import { GitBranchIcon, ImageIcon, PlusIcon } from "lucide-react";

import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";

import { useDismiss } from "./use-dismiss";

const ITEM =
  "flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-sm text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0";

/** The other ways to start, behind one button. Not a portal, so it has the landing page's own theme. */
export const LandingAddButton = ({ onImport }: { onImport: () => void }) => {
  const { openFileDialog } = usePromptInputAttachments();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(open, ref, (byKey) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  });

  return (
    <div
      ref={ref}
      data-landing-add
      className="relative flex shrink-0"
      onBlur={({ currentTarget, relatedTarget }) => {
        // Tab moved on. A press on an entry can blur to nothing first, which must not close it.
        if (relatedTarget && !currentTarget.contains(relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label="Add pictures or import from GitHub"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex size-9 items-center justify-center rounded-lg text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <PlusIcon className="size-4.5" />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-2 w-56 rounded-md border border-border bg-card p-1 shadow-float max-[480px]:right-0 max-[480px]:left-auto">
          <button
            type="button"
            className={ITEM}
            onClick={() => {
              setOpen(false);
              openFileDialog();
            }}
          >
            <ImageIcon />
            Attach pictures
          </button>
          <button type="button" className={ITEM} onClick={onImport}>
            <GitBranchIcon />
            Import from GitHub
          </button>
        </div>
      )}
    </div>
  );
};
