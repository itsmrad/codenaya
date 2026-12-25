import { ChevronDownIcon } from "lucide-react";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Delivery } from "../message-queue";

const CHOICES = [
  { value: "after", label: "After this", hint: "Waits until this run ends, with the model and mode picked here." },
  { value: "steer", label: "Add to this work", hint: "The agent reads it at its next step. The run keeps its model and mode." },
  { value: "aside", label: "Ask now", hint: "Get an answer while the run goes on. It can read your files, not change them." },
] as const;

/**
 * The arrow half of the send button during a run: what a message sent now does.
 * The choice stays for the next ones, and Enter uses it.
 */
export const DeliveryMenu = ({
  delivery,
  onDeliveryChange,
}: {
  delivery: Delivery;
  onDeliveryChange: (delivery: Delivery) => void;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <PromptInputButton
        size="sm"
        aria-label="When to send during a run"
        // The hairline sets the arrow apart from the button it shares a shape with.
        className="group relative h-8.5 w-7 rounded-l-none rounded-r-[9px] px-0 text-muted-foreground before:absolute before:inset-y-2 before:left-0 before:w-px before:bg-input hover:text-foreground has-[>svg]:px-0 max-md:h-11 max-md:w-11 pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <ChevronDownIcon className="size-4 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
      </PromptInputButton>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" side="top" sideOffset={8} className="w-72 max-w-[calc(100vw-2rem)]">
      <DropdownMenuRadioGroup value={delivery} onValueChange={(value) => onDeliveryChange(value as Delivery)}>
        {CHOICES.map(({ value, label, hint }) => (
          <DropdownMenuRadioItem key={value} value={value} aria-label={label} className="py-2">
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{label}</span>
              <span className="text-xs text-muted-foreground">{hint}</span>
            </span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
);
