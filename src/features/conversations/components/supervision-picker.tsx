import { HandIcon } from "lucide-react";
import { toast } from "sonner";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useProject, useSetAskBefore, useSetProof } from "@/features/projects/hooks/use-projects";
import { convexErrorMessage } from "@/lib/convex-error";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import { TOOL_BUTTON } from "./composer-attach-button";

/** The project's `askBefore`; "never" stands for its absence. */
type Choice = "never" | "deletes" | "changes";

const SUPERVISED = [
  { value: "deletes", label: "Ask before deletes", hint: "It asks each time before it deletes files or folders." },
  { value: "changes", label: "Ask before any change", hint: "It also asks once per message, before its first change." },
] as const;

const PROOF_HINT = "Lists 3 to 5 points from your request and tries them in the app. Uses more credits.";

const Item = ({ value, label, hint, name = label }: { value: Choice; label: string; hint: string; name?: string }) => (
  <DropdownMenuRadioItem value={value} aria-label={`${name}. ${hint}`} className="py-2">
    <span className="flex flex-col gap-0.5">
      <span className="font-medium">{label}</span>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </span>
  </DropdownMenuRadioItem>
);

/** Whether the agent asks its owner before it changes the project, and whether it proves its work. Saved with the project. */
export const SupervisionPicker = ({ projectId }: { projectId: Id<"projects"> }) => {
  const project = useProject(projectId);
  const setAskBefore = useSetAskBefore();
  const setProof = useSetProof();
  const choice: Choice = project?.askBefore ?? "never";
  const supervised = SUPERVISED.find(({ value }) => value === choice);

  const save = async (saving: Promise<unknown>) => {
    try {
      await saving;
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to save this choice. Please try again."));
    }
  };

  const label = (supervised ? `Supervised: ${supervised.label.toLowerCase()}` : "Unsupervised") + (project?.proof ? ", proves its work" : "");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PromptInputButton
          aria-label={label}
          title={label}
          disabled={!project}
          className={cn(TOOL_BUTTON, (supervised || project?.proof) && "bg-accent text-foreground dark:hover:bg-accent")}
        >
          <HandIcon className="size-4" />
        </PromptInputButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" sideOffset={8} className="w-76 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup value={choice} onValueChange={(value) => void save(setAskBefore({ id: projectId, askBefore: value === "never" ? undefined : value as Exclude<Choice, "never"> }))}>
          <Item value="never" label="Unsupervised" hint="The agent does everything without asking." />
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">Supervised</DropdownMenuLabel>
          {SUPERVISED.map((item) => (
            <Item key={item.value} {...item} name={`Supervised: ${item.label.toLowerCase()}`} />
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={project?.proof ?? false}
          onCheckedChange={(proof) => void save(setProof({ id: projectId, proof }))}
          aria-label={`Prove it works. ${PROOF_HINT}`}
          className="py-2"
        >
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">Prove it works</span>
            <span className="text-xs text-muted-foreground">{PROOF_HINT}</span>
          </span>
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          Counts from your next message. Connected services always ask before a risky action.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
