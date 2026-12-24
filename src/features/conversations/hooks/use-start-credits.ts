import { usePlatformModelsOrCatalog } from "@/features/ai-providers/hooks/use-ai-providers";
import { useCreditUsage } from "@/features/billing/hooks/use-credit-usage";

import { creditsNeeded } from "../credits-needed";

/** What the user has left, live, and what starting a run on Codenaya AI takes. The server checks every send. */
export const useStartCredits = () => {
  const usage = useCreditUsage();
  const platform = usePlatformModelsOrCatalog();
  const neededFor = (modelId?: string, swarm = false) => creditsNeeded(platform, modelId, swarm);
  return { usage, neededFor };
};
