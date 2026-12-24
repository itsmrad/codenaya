import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { RadioGroup } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

import type { Delivery } from "../message-queue";

const CHOICES = [
  { value: "after", label: "After this" },
  { value: "steer", label: "Add to this work" },
] as const;

/** What a message sent during a run does. The choice stays for the next ones, and Enter uses it. */
export const DeliveryToggle = ({
  delivery,
  onDeliveryChange,
}: {
  delivery: Delivery;
  onDeliveryChange: (delivery: Delivery) => void;
}) => (
  <RadioGroup
    aria-label="When to send during a run"
    value={delivery}
    onValueChange={(value) => onDeliveryChange(value as Delivery)}
    orientation="horizontal"
    className="flex w-fit items-center rounded-lg bg-secondary p-0.5"
  >
    {CHOICES.map(({ value, label }) => (
      <RadioGroupPrimitive.Item
        key={value}
        value={value}
        // As in PlanModeToggle: Radix defers arrow focus.
        onFocus={() => { if (delivery !== value) onDeliveryChange(value); }}
        asChild
      >
        <PromptInputButton
          size="sm"
          className={cn(
            "h-7 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground hover:text-foreground max-md:h-11 pointer-coarse:h-11",
            delivery === value &&
              "bg-card text-foreground shadow-card hover:bg-card dark:bg-accent dark:hover:bg-accent",
          )}
        >
          {label}
        </PromptInputButton>
      </RadioGroupPrimitive.Item>
    ))}
  </RadioGroup>
);
