import { PaperclipIcon } from "lucide-react";

import { PromptInputButton, usePromptInputAttachments } from "@/components/ai-elements/prompt-input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// Apart from composer-attachments.tsx, so a box that has no pictures yet doesn't load the draft store.

/** An icon button in the composer: 32 px with a mouse, 44 px high where a finger is likely. Narrower when Send would not fit. */
export const TOOL_BUTTON =
  "size-8 min-w-7 shrink rounded-sm text-muted-foreground hover:text-foreground max-md:h-11 max-md:w-10 pointer-coarse:h-11 pointer-coarse:w-10";

export const ComposerAttachButton = ({
  label = "Attach files",
  hint = "Attach images or text files",
  className = TOOL_BUTTON,
}: {
  label?: string;
  hint?: string;
  className?: string;
}) => {
  const { openFileDialog } = usePromptInputAttachments();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <PromptInputButton
          aria-label={label}
          className={className}
          onClick={openFileDialog}
        >
          <PaperclipIcon className="size-4" />
        </PromptInputButton>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
};
