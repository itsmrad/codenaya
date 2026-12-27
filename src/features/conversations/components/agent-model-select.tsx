import type { ReactNode } from "react";

import {
  PromptInputSelect,
  PromptInputSelectContent,
  PromptInputSelectItem,
  PromptInputSelectTrigger,
  PromptInputSelectValue,
} from "@/components/ai-elements/prompt-input";
import { SelectGroup, SelectLabel } from "@/components/ui/select";
import { VendorIcon } from "@/components/vendor-icon";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  CHATGPT_PROVIDER,
  PLATFORM_PROVIDER,
  keyDisplayName,
  keyGroupLabel,
  keyModels,
  pickerKeys,
  runModelLabel,
} from "@/features/ai-providers/registry";
import { resolveCatalogModel } from "@/features/ai-providers/platform";
import { minRunCredits } from "@/features/billing/credits";
import {
  fromChoiceValue,
  toChoiceValue,
} from "@/features/ai-providers/model-choice";
import {
  useAiProviderKeys,
  usePlatformModelsOrCatalog,
} from "@/features/ai-providers/hooks/use-ai-providers";

import { cn } from "@/lib/utils";

import type { AgentModelChoice } from "../agent-models";

const TRIGGER_LABEL = "Agent model";

/** Opens the picker inside `panel`, from a button elsewhere in it. */
export const openModelPicker = (panel: HTMLElement | null) => {
  const trigger = panel?.querySelector<HTMLElement>(`[aria-label="${TRIGGER_LABEL}"]`);
  trigger?.focus();
  // A key, not click(): Radix ignores a click once a mouse has pressed the trigger.
  trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
};

/** Item with a muted tag on the right (the model's vendor or key). Drawn as
 *  `::after` so the trigger, which mirrors the item text, shows the name only. */
const TAGGED_ITEM =
  "after:ml-auto after:shrink-0 after:pl-4 after:text-[11px] after:text-muted-foreground after:content-[attr(data-tag)]";

interface AgentModelSelectProps {
  value: AgentModelChoice;
  onValueChange: (model: AgentModelChoice) => void;
  disabled?: boolean;
  /** Extra trigger classes, e.g. to fill a toolbar cell. */
  triggerClassName?: string;
  /** Extra classes for the dropdown list. */
  contentClassName?: string;
  /** Shown above and below the list, e.g. the prompt box's menu strip and note. */
  header?: ReactNode;
  footer?: ReactNode;
  /** Put each model's vendor mark before its name. */
  withIcons?: boolean;
  /** Leave out the user's ChatGPT plan, for work it can't be used for. */
  withoutPlan?: boolean;
}

/**
 * Codenaya's models and one group per active key the user brought. A key that has since been marked
 * invalid stays listed while it is selected, so the current choice still
 * shows (and the run explains what is wrong).
 */
export const AgentModelSelect = ({
  value,
  onValueChange,
  disabled,
  triggerClassName,
  contentClassName,
  header,
  footer,
  withIcons = false,
  withoutPlan = false,
}: AgentModelSelectProps) => {
  const icon = (vendor: string) => withIcons && <VendorIcon vendor={vendor} />;
  const keys = (useAiProviderKeys() ?? []).filter(({ provider }) => !withoutPlan || provider !== CHATGPT_PROVIDER);
  const keyGroups = pickerKeys(keys, value.keyId);
  const selectedKey = keys.find((key) => key._id === value.keyId);
  const platform = usePlatformModelsOrCatalog();
  const selectedPlatformModel = resolveCatalogModel(platform, value.modelId);
  const isLocked = !value.keyId && platform.lockedModelIds.includes(value.modelId);

  return (
    <PromptInputSelect
      // Empty shows the placeholder: a saved pick the plan leaves out asks for another.
      value={isLocked ? "" : toChoiceValue(value)}
      // In a form, Radix also reports the switch to empty; that is not a pick.
      onValueChange={(next) => next && onValueChange(fromChoiceValue(next))}
      disabled={disabled}
    >
      {/* A narrow panel truncates the name; the tooltip keeps it readable (#217). */}
      <Tooltip>
        <TooltipTrigger asChild>
          <PromptInputSelectTrigger
            size="sm"
            aria-label={TRIGGER_LABEL}
            aria-invalid={isLocked || undefined}
            className={cn(
              "h-7 w-56 min-w-0 max-w-full gap-1 rounded-md px-2 text-xs dark:bg-transparent dark:hover:bg-accent",
              triggerClassName,
            )}
          >
            <PromptInputSelectValue placeholder="Pick a model" />
          </PromptInputSelectTrigger>
        </TooltipTrigger>
        <TooltipContent>
          {isLocked
            ? "Your saved model isn't on your plan. Pick another one."
            : selectedKey
              ? runModelLabel(value.modelId, selectedKey)
              : runModelLabel({ id: selectedPlatformModel.id, label: selectedPlatformModel.name })}
        </TooltipContent>
      </Tooltip>
      <PromptInputSelectContent position="popper" align="start" className={cn("max-h-80", contentClassName)}>
        {header}
        <SelectGroup>
          <SelectLabel>{PLATFORM_PROVIDER.label}</SelectLabel>
          {platform.models.map((model) => (
            <PromptInputSelectItem
              key={model.id}
              value={toChoiceValue({ modelId: model.id })}
              data-tag={
                model.pricing
                  ? `${model.vendor} · ~${minRunCredits(model.pricing)} cr`
                  : model.vendor
              }
              className={TAGGED_ITEM}
            >
              {icon(model.vendor)}
              {/* Its own span, so the trigger truncates the name instead of wrapping it to one word. */}
              <span className="truncate">{model.name}</span>
            </PromptInputSelectItem>
          ))}
        </SelectGroup>
        {keyGroups.map((key) => (
          <SelectGroup key={key._id}>
            <SelectLabel>{keyGroupLabel(key)}</SelectLabel>
            {keyModels(key).map((model) => (
              <PromptInputSelectItem
                key={model.id}
                value={toChoiceValue({ keyId: key._id, modelId: model.id })}
                data-tag={keyDisplayName(key)}
                className={TAGGED_ITEM}
              >
                {icon(key.provider)}
                <span className="truncate">{model.label}</span>
              </PromptInputSelectItem>
            ))}
          </SelectGroup>
        ))}
        {footer}
      </PromptInputSelectContent>
    </PromptInputSelect>
  );
};
