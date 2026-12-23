import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { modelIdsFor } from "@/features/ai-providers/registry";
import {
  envCatalog,
  platformProviderId,
  resolveCatalogModel,
} from "@/features/ai-providers/platform";
import {
  type PlatformModels,
  isUnsavedLockedDefault,
  useAiPreferences,
  useAiProviderKeys,
  usePlatformModels,
} from "@/features/ai-providers/hooks/use-ai-providers";
import type { AiProviderKeySummary } from "../../../../convex/aiProviders";

import type { AgentModelChoice } from "../agent-models";

const STORAGE_KEY = "codenaya:agent-model";

const PROMO_ENDED_NOTICE =
  "The free Claude promotion has ended, so we switched you to your default model.";

// In-memory copy so the choice still sticks for the session when storage is
// unavailable (private mode, blocked site data). `undefined` means "not read
// yet"; `null` means nothing was picked in this browser.
let currentModel: AgentModelChoice | null | undefined;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

/** Stored as JSON `{ keyId?, modelId }`; older builds stored a bare platform id. */
function parseStored(raw: string | null): AgentModelChoice | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as AgentModelChoice).modelId === "string"
    ) {
      const { keyId, modelId } = parsed as AgentModelChoice;
      return typeof keyId === "string" ? { keyId, modelId } : { modelId };
    }
    return null;
  } catch {
    return { modelId: raw };
  }
}

function readModel(): AgentModelChoice | null {
  if (currentModel === undefined) {
    try {
      currentModel = parseStored(localStorage.getItem(STORAGE_KEY));
    } catch {
      currentModel = null;
    }
  }
  return currentModel;
}

function onStorage(event: StorageEvent) {
  if (event.key === STORAGE_KEY) {
    currentModel = undefined;
    notify();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", onStorage);

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

/** Saves the browser's pick; signed-out pickers (the landing page) call it directly. */
export function setModel(model: AgentModelChoice) {
  currentModel = model;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(model));
  } catch {
    // Storage unavailable: the in-memory value still applies for this session.
  }
  notify();
}

/**
 * Whether a choice can still be sent: one of the platform models the user may
 * pick, or a model of one of the user's keys. While any of the lists is
 * loading the choice is kept; the server validates it either way. A model the
 * user's plan leaves out is kept too: the picker asks for another one, rather
 * than switching the user to a model or key they didn't choose.
 */
function isAvailable(
  choice: AgentModelChoice,
  keys: AiProviderKeySummary[] | undefined,
  platform: PlatformModels | undefined,
) {
  if (!choice.keyId) {
    if (!platform) return true;
    return platform.models.some((m) => m.id === choice.modelId) || platform.lockedModelIds.includes(choice.modelId);
  }
  if (!keys) return true;
  const key = keys.find((k) => k._id === choice.keyId);
  return Boolean(key && modelIdsFor(key).includes(choice.modelId));
}

/** The model picked in this browser, if any, without the signed-in lookups. */
export const useStoredAgentModel = () =>
  // Server render has no storage; the client re-renders with the saved value.
  useSyncExternalStore(subscribe, readModel, () => null);

/**
 * The agent model for the next run: the one picked in this browser (persisted
 * to localStorage), else the user's default from Settings → AI providers, else
 * the platform default. A pick whose key was deleted falls through.
 */
export function useAgentModel() {
  const stored = useStoredAgentModel();
  const keys = useAiProviderKeys();
  const preferences = useAiPreferences();
  const platform = usePlatformModels();

  const preferred: AgentModelChoice | null =
    preferences && !isUnsavedLockedDefault(preferences, platform)
      ? {
          ...(preferences.defaultKeyId ? { keyId: preferences.defaultKeyId } : {}),
          modelId: preferences.defaultModelId,
        }
      : null;

  const model =
    [stored, preferred].find(
      (choice): choice is AgentModelChoice =>
        choice !== null && isAvailable(choice, keys, platform),
    ) ?? {
      modelId: resolveCatalogModel<{ id: string }>(
        platform ?? envCatalog(platformProviderId()),
        undefined,
      ).id,
    };

  // A pick saved during the ended GitHub promotion (ADR 0009): say so once and
  // save the fallback, after the keys and preferences that decide it load.
  const endedPromoPick =
    stored !== null &&
    !stored.keyId &&
    platform?.promoModelIds.includes(stored.modelId) === true &&
    keys !== undefined &&
    preferences !== undefined;
  const { keyId, modelId } = model;
  useEffect(() => {
    if (!endedPromoPick) return;
    setModel(keyId ? { keyId, modelId } : { modelId });
    toast.info(PROMO_ENDED_NOTICE, { id: "promo-ended" });
  }, [endedPromoPick, keyId, modelId]);

  return [model, setModel] as const;
}
