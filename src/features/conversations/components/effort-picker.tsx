import { GaugeIcon } from "lucide-react";
import { toast } from "sonner";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAiProviderKeys, usePlatformModelsOrCatalog } from "@/features/ai-providers/hooks/use-ai-providers";
import { resolveCatalogModel } from "@/features/ai-providers/platform";
import { type ThinkingEffort, takesEffort } from "@/features/ai-providers/thinking-effort";
import { useProject, useSetThinkingEffort } from "@/features/projects/hooks/use-projects";
import { convexErrorMessage } from "@/lib/convex-error";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { TOOL_BUTTON } from "./composer-attachments";

/** The project's `thinkingEffort`; "normal" stands for its absence. */
type Choice = "normal" | ThinkingEffort;

const CHOICES = [
  { value: "quick", label: "Quick", hint: "Thinks less. Cheaper, for small and clear changes." },
  { value: "normal", label: "Normal", hint: "The model's own default." },
  { value: "deep", label: "Deep", hint: "Thinks longer. Slower and uses more credits, for hard problems." },
] as const;

/** Whether the picked model's provider lets us choose how hard it thinks. */
const useTakesEffort = ({ keyId, modelId }: AgentModelChoice) => {
  const keys = useAiProviderKeys();
  const platform = usePlatformModelsOrCatalog();
  if (keyId) {
    const key = keys?.find(({ _id }) => _id === keyId);
    return key !== undefined && takesEffort(key.provider, modelId);
  }
  const model = resolveCatalogModel(platform, modelId);
  // Before an admin saves a catalog, its entries name their provider themselves.
  return "provider" in model ? takesEffort(model.provider as Parameters<typeof takesEffort>[0], model.id) : model.effort === true;
};

/** How hard the agent thinks in this project. Nothing for a model that offers no choice. */
export const EffortPicker = ({ projectId, model }: { projectId: Id<"projects">; model: AgentModelChoice }) => {
  const project = useProject(projectId);
  const setThinkingEffort = useSetThinkingEffort();
  if (!useTakesEffort(model)) return null;
  const choice: Choice = project?.thinkingEffort ?? "normal";

  const choose = async (next: Choice) => {
    try {
      await setThinkingEffort({ id: projectId, effort: next === "normal" ? undefined : next });
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to save this choice. Please try again."));
    }
  };

  const label = `Thinking: ${CHOICES.find(({ value }) => value === choice)!.label}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PromptInputButton
          aria-label={label}
          title={label}
          disabled={!project}
          className={cn(TOOL_BUTTON, "shrink-0", choice !== "normal" && "bg-accent text-foreground dark:hover:bg-accent")}
        >
          <GaugeIcon className="size-4" />
        </PromptInputButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" sideOffset={8} className="w-76 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup value={choice} onValueChange={(value) => void choose(value as Choice)}>
          {CHOICES.map(({ value, label: name, hint }) => (
            <DropdownMenuRadioItem key={value} value={value} aria-label={`${name}. ${hint}`} className="py-2">
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{name}</span>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <p className="px-2 py-1.5 text-xs text-muted-foreground">Counts from your next message in this project.</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
