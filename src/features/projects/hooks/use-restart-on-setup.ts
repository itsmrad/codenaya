import { useEffect, useRef } from "react";

import { activeSetup, setupKey } from "@/features/sandbox-preview/utils/project-setup";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useProject } from "./use-projects";

/** Starts the preview again when the project's saved commands change, in this tab, another one or by the agent. */
export const useRestartOnSetup = (projectId: Id<"projects">, restart: () => void) => {
  const project = useProject(projectId);
  const key = project ? setupKey(activeSetup(project.settings)) : undefined;
  const lastKey = useRef(key);
  useEffect(() => {
    if (key === undefined || key === lastKey.current) return;
    const isFirst = lastKey.current === undefined;
    lastKey.current = key;
    if (!isFirst) restart();
  }, [key, restart]);
};
