"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import type { ProjectFramework } from "../utils/project-framework";
import type { ComposerMode } from "@/features/conversations/components/plan-mode-toggle";
import type { DesignKitName } from "@/features/conversations/design-kits";
import { useStartPictures } from "../hooks/use-start-pictures";
import { useCreateProjectFromPrompt } from "../hooks/use-create-project-from-prompt";
import { PromptComposer } from "./prompt-composer";

interface NewProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const NewProjectDialog = ({
  open,
  onOpenChange,
}: NewProjectDialogProps) => {
  const { createProject, isSubmitting } = useCreateProjectFromPrompt();
  const pictures = useStartPictures();

  const handleSubmit = async (prompt: string, mode: ComposerMode, framework?: ProjectFramework, designKit?: DesignKitName, planFirst?: boolean) => {
    const created = await createProject(prompt, undefined, false, mode, framework, designKit, planFirst);
    if (created) onOpenChange(false);
    return created;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl p-0">
        <DialogHeader className="gap-1 px-4 pt-4 text-left">
          <DialogTitle className="text-sm font-medium">
            What do you want to build?
          </DialogTitle>
          <DialogDescription className="text-xs">
            Describe your project and AI will help you create it.
          </DialogDescription>
        </DialogHeader>
        <div className="px-3 pb-3 pt-1">
          <PromptComposer
            pictures={pictures}
            onSubmit={handleSubmit}
            isSubmitting={isSubmitting}
            autoFocus
          />
        </div>
      </DialogContent>
    </Dialog>
  );
};
