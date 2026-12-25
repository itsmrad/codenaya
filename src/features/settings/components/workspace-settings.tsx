"use client";

import { toast } from "sonner";

import { RadioGroup } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import type { WorkspaceMode } from "@/features/projects/utils/workspace-mode";

import { useSetWorkspaceMode, useWorkspaceMode } from "../hooks/use-workspace-mode";
import { PictureChoice } from "./picture-choice";
import { SettingsSection, SettingsStatus } from "./settings-section";
import { WorkspaceSketch } from "./workspace-sketch";

const MODES: { value: WorkspaceMode; label: string; description: string }[] = [
  {
    value: "chat",
    label: "Chat-first",
    description: "Chat and preview only, best for building without code.",
  },
  {
    value: "ide",
    label: "IDE",
    description: "Chat, code editor, files and preview.",
  },
  {
    value: "board",
    label: "Agent board",
    description: "Opens on the board of swarm tasks, with chat and preview a click away.",
  },
];

export const WorkspaceSettings = () => {
  const { mode, loaded, failed, swarmEnabled } = useWorkspaceMode();
  // The board is a swarm view (#525): hidden while the switch is off or loading.
  const modes = swarmEnabled ? MODES : MODES.filter(({ value }) => value !== "board");
  const setWorkspaceMode = useSetWorkspaceMode();

  const onValueChange = (value: string) => {
    setWorkspaceMode({ workspaceMode: value as WorkspaceMode }).catch(() =>
      toast.error("Could not save the workspace mode"),
    );
  };

  return (
    <SettingsSection
      title="Workspace mode"
      description="Pick the layout projects open in. In Chat-first you can still open the code for one visit."
    >
      {failed && (
        <div role="status">
          <SettingsStatus state="failed">The workspace mode can&apos;t be loaded right now. Try again later.</SettingsStatus>
        </div>
      )}
      <RadioGroup
        aria-label="Workspace mode"
        value={mode}
        disabled={!loaded}
        onValueChange={onValueChange}
        className={cn("grid-cols-1 gap-x-6 gap-y-8", modes.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}
      >
        {modes.map(({ value, label, description }) => (
          <PictureChoice key={value} id={`workspace-mode-${value}`} value={value} label={label} description={description}>
            <WorkspaceSketch mode={value} />
          </PictureChoice>
        ))}
      </RadioGroup>
    </SettingsSection>
  );
};
