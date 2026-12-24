import { useMutation, useQuery } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** Starting a pipeline and approving a stage go through routes: see `../requests.ts`. */
export const usePipelines = (projectId: Id<"projects">) => useQuery(api.botPipelines.list, { projectId });
export const useCreatePipeline = () => useMutation(api.botPipelines.create);
export const useUpdatePipeline = () => useMutation(api.botPipelines.update);
export const useRemovePipeline = () => useMutation(api.botPipelines.remove);
export const useEndPipelineRun = () => useMutation(api.botPipelines.end);
