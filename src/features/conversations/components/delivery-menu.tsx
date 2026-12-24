import { ChevronDownIcon } from "lucide-react";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import type { Delivery } from "../message-queue";

const CHOICES = [
  { value: "after", label: "After this", hint: "Waits until this run ends, with the model and mode picked here." },
  { value: "steer", label: "Add to this work", hint: "The agent reads it at its next step. The run keeps its model and mode." },
] as const;

/**
 * The arrow half of the send button during a run: what a message sent now does.
 * The choice stays for the next ones, and Enter uses it.
 */
export const DeliveryMenu = ({
  delivery,
  onDeliveryChange,
  className,
}: {
  delivery: Delivery;
  onDeliveryChange: (delivery: Delivery) => void;
  className?: string;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <PromptInputButton
        size="sm"
        variant="outline"
        aria-label="When to send during a run"
        className={cn("group w-8 px-0 max-md:w-11 pointer-coarse:w-11", className)}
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
