"use client";

import { Authenticated } from "convex/react";

import { PlanLimitsProvider } from "@/features/billing/components/plan-limits";

import { ImportGithubDialog } from "./import-github-dialog";
import { NewProjectDialog } from "./new-project-dialog";

interface CommandPaletteDialogsProps {
  restrictFree: boolean;
  newProjectOpen: boolean;
  onNewProjectOpenChange: (open: boolean) => void;
  importOpen: boolean;
  onImportOpenChange: (open: boolean) => void;
}

/**
 * The palette's create dialogs, in their own module so their form and composer
 * code is fetched only once the palette is used. Each dialog still mounts only
 * while open: the composer subscribes to model queries.
 */
export const CommandPaletteDialogs = ({
  restrictFree,
  newProjectOpen,
  onNewProjectOpenChange,
  importOpen,
  onImportOpenChange,
}: CommandPaletteDialogsProps) => (
  <Authenticated>
    {newProjectOpen && (
      <PlanLimitsProvider restrictFree={restrictFree}>
        <NewProjectDialog open onOpenChange={onNewProjectOpenChange} />
      </PlanLimitsProvider>
    )}
    {importOpen && <ImportGithubDialog open onOpenChange={onImportOpenChange} />}
  </Authenticated>
);
