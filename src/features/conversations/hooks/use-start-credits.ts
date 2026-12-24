import { AUTO_MODEL_ID, autoMinRunCredits } from "@/features/ai-providers/auto-route";
import { usePlatformModelsOrCatalog } from "@/features/ai-providers/hooks/use-ai-providers";
import { resolveCatalogModel } from "@/features/ai-providers/platform";
import { MIN_SWARM_CREDITS, minRunCredits } from "@/features/billing/credits";
import { useCreditUsage } from "@/features/billing/hooks/use-credit-usage";

/** What the user has left, live, and what starting a run on Codenaya AI takes. The server checks every send. */
export const useStartCredits = () => {
  const usage = useCreditUsage();
  const platform = usePlatformModelsOrCatalog();
  const neededFor = (modelId?: string, swarm = false) => {
    if (swarm) return MIN_SWARM_CREDITS;
    if (modelId === AUTO_MODEL_ID) return autoMinRunCredits(platform.models);
    return minRunCredits(modelId ? resolveCatalogModel(platform, modelId).pricing : undefined);
  };
  return { usage, neededFor };
};
