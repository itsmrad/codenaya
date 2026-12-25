import { useQuery } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** The project's sketch while `wanted`, else and until there is one: nothing. */
export const useSketch = (projectId: Id<"projects">, wanted: boolean) =>
  useQuery(api.sketches.getForProject, wanted ? { projectId } : "skip");
