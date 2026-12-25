import { useAiProviderKeys, usePlatformModelsOrCatalog } from "@/features/ai-providers/hooks/use-ai-providers";
import { resolveCatalogModel } from "@/features/ai-providers/platform";
import { modelAcceptsImages } from "@/features/ai-providers/registry";

import type { AgentModelChoice } from "../agent-models";
import { visionSwitchTarget } from "../vision-switch";

/** Whether the picked model reads images, and else the one to offer instead (#562). */
export const useImageSupport = (agentModel: AgentModelChoice) => {
  // A key still loading (or gone) is left to the server to check.
  const modelKeys = useAiProviderKeys();
  const platform = usePlatformModelsOrCatalog();
  const modelKey = modelKeys?.find((key) => key._id === agentModel.keyId);
  const acceptsImages = !agentModel.keyId
    ? resolveCatalogModel(platform, agentModel.modelId).vision
    : !modelKey || modelAcceptsImages(agentModel.modelId, modelKey);
  return {
    acceptsImages,
    visionSwitch: acceptsImages ? undefined : visionSwitchTarget(agentModel, platform, modelKey),
  };
};
