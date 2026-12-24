import { AUTO_MODEL_ID, autoMinRunCredits } from "../ai-providers/auto-route";
import { resolveCatalogModel } from "../ai-providers/platform";
import { MIN_SWARM_CREDITS, minRunCredits } from "../billing/credits";

// On its own: the dashboard and landing load it, and must not load the ending card's words with it.

export type Platform = {
  models: NonNullable<Parameters<typeof autoMinRunCredits>[0]>;
  defaultModelId: string;
};

/** What starting a run on Codenaya AI takes. The server checks every send. */
export const creditsNeeded = (platform: Platform, modelId?: string, swarm = false) => {
  if (swarm) return MIN_SWARM_CREDITS;
  if (modelId === AUTO_MODEL_ID) return autoMinRunCredits(platform.models);
  return minRunCredits(modelId ? resolveCatalogModel(platform, modelId).pricing : undefined);
};
