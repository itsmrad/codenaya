import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { RadioGroup } from "@/components/ui/radio-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatShortcutKey } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

import type { MessageMode } from "../plan-mode";

export type ComposerMode = "build" | MessageMode;

const PLAN_SHORTCUT = ["alt", "m"].map((key) => formatShortcutKey(key, false)).join("+");

const MODES = [
  { value: "build", label: "Build", short: "Build", hint: "Build with one agent" },
  { value: "plan", label: "Ask / Plan", short: "Plan", hint: `Read-only: answers questions or plans, never changes files (${PLAN_SHORTCUT} in composer)` },
  { value: "swarm", label: "Swarm", short: "Swarm", hint: "Build with a team of workers" },
] as const;

/** Mutually exclusive modes, as radios with arrow keys; build keeps the message's mode omitted. */
export const PlanModeToggle = ({
  mode,
  onModeChange,
  swarm = true,
  disabled = false,
  size = "default",
}: {
  mode: ComposerMode;
  onModeChange: (mode: ComposerMode) => void;
  /** Off: the Swarm option is hidden (the SWARM_ENABLED kill switch). */
  swarm?: boolean;
  disabled?: boolean;
  /** default: equal parts of the full width. sm: short labels, for the project composer's toolbar. */
  size?: "default" | "sm";
}) => (
  <RadioGroup
    aria-label="Message mode"
    value={mode}
    onValueChange={(value) => onModeChange(value as ComposerMode)}
    disabled={disabled}
    orientation="horizontal"
    className={cn(
      "flex shrink-0",
      size === "sm" ? "gap-0.5" : "w-full gap-0.5 *:[button]:min-w-0 *:[button]:flex-1",
    )}
  >
    <span role="status" aria-label="Message mode" aria-live="polite" className="sr-only">
      {mode === "plan" ? "Plan" : mode === "swarm" ? "Swarm" : "Build"} mode on
    </span>
    {MODES.filter(({ value }) => swarm || value !== "swarm").map(({ value, label, short, hint }) => (
      <Tooltip key={value}>
        <RadioGroupPrimitive.Item
          value={value}
          aria-label={label}
          // Radix defers arrow focus; keyup can clear its check-on-focus flag first.
          onFocus={() => { if (mode !== value) onModeChange(value); }}
          asChild
        >
          <TooltipTrigger asChild>
            {size === "sm" ? (
              <PromptInputButton
                size="sm"
                className={cn(
                  "h-9 rounded-lg px-2.5 text-[13px]/[1.333] font-medium text-muted-foreground hover:bg-muted hover:text-foreground @max-[600px]:flex-1",
                  mode === value && "bg-accent text-foreground hover:bg-accent dark:hover:bg-accent",
                )}
              >
                <span>{short}</span>
              </PromptInputButton>
            ) : (
              // Words, not icons: the mode decides what the message does.
              <PromptInputButton
                size="sm"
                className={cn(
                  "h-8 rounded-sm px-1 text-[13px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground max-md:h-11 pointer-coarse:h-11",
                  mode === value && "bg-accent font-semibold text-foreground hover:bg-accent dark:hover:bg-accent",
                )}
              >
                <span className="truncate">{label}</span>
              </PromptInputButton>
            )}
          </TooltipTrigger>
        </RadioGroupPrimitive.Item>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    ))}
  </RadioGroup>
);
