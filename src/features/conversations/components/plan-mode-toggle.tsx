import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { HammerIcon, ListChecksIcon, UsersIcon } from "lucide-react";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { RadioGroup } from "@/components/ui/radio-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatShortcutKey } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

import type { MessageMode } from "../plan-mode";

export type ComposerMode = "build" | MessageMode;

const PLAN_SHORTCUT = ["alt", "m"].map((key) => formatShortcutKey(key, false)).join("+");

const MODES = [
  { value: "build", label: "Build", short: "Build", icon: HammerIcon, hint: "Build with one agent" },
  { value: "plan", label: "Ask / Plan", short: "Plan", icon: ListChecksIcon, hint: `Read-only: answers questions or plans, never changes files (${PLAN_SHORTCUT} in composer)` },
  { value: "swarm", label: "Swarm", short: "Swarm", icon: UsersIcon, hint: "Build with a team of workers" },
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
  /** sm: full-height mono cells with short labels, for the project composer's toolbar. */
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
      size === "sm" ? "h-full items-stretch" : "items-center rounded-lg bg-secondary p-0.5",
    )}
  >
    <span role="status" aria-label="Message mode" aria-live="polite" className="sr-only">
      {mode === "plan" ? "Plan" : mode === "swarm" ? "Swarm" : "Build"} mode on
    </span>
    {MODES.filter(({ value }) => swarm || value !== "swarm").map(({ value, label, short, icon: Icon, hint }) => (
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
                variant={mode === value ? "secondary" : "ghost"}
                className="h-full gap-1.5 rounded-none font-mono text-[10px] uppercase tracking-[0.12em] focus-visible:ring-inset has-[>svg]:px-2.5"
              >
                <Icon className="size-3.5" />
                {/* Icon only until the composer (@container) has room beside the model name. */}
                <span className="hidden @[700px]:inline">{short}</span>
              </PromptInputButton>
            ) : (
              // Words, not icons: the mode decides what the message does.
              <PromptInputButton
                size="sm"
                className={cn(
                  "h-7 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground hover:text-foreground max-md:h-10 pointer-coarse:h-10 @max-[340px]:px-2",
                  mode === value &&
                    "bg-card text-foreground shadow-card hover:bg-card dark:bg-accent dark:hover:bg-accent",
                )}
              >
                {label === short ? label : (
                  <>
                    <span className="hidden @[380px]:inline">{label}</span>
                    <span className="@[380px]:hidden">{short}</span>
                  </>
                )}
              </PromptInputButton>
            )}
          </TooltipTrigger>
        </RadioGroupPrimitive.Item>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    ))}
  </RadioGroup>
);
