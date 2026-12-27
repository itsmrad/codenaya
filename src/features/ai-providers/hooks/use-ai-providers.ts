import ky, { HTTPError } from "ky";
import { useMutation, useQuery } from "convex/react";

import { AUTO_MODEL, autoRouteModel } from "../auto-route";
import { type PublicCatalogModel, pickableModels, promoModelIds } from "../catalog";
import { envCatalog, platformProviderId, resolveCatalogModel } from "../platform";
import type { AI_PROVIDER_IDS } from "../registry";
import { DEFAULT_AGENT_MODEL_ID } from "../../conversations/agent-models";
import { useFreeLimited } from "../../billing/components/plan-limits";
import { planCatalog } from "../../billing/model-access";
import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";

/**
 * Bindings for the AI providers settings tab. Keys are listed and deleted in
 * Convex, but created and tested through `/api/ai-providers`, which holds the
 * KEK and talks to the provider. Nothing here ever receives key material.
 */

/** The signed-in user's keys, newest first, as browser-safe summaries. */
export const useAiProviderKeys = () => useQuery(api.aiProviders.list);

/** The platform models the user may pick now, and the platform default. */
export interface PlatformModels {
  models: PublicCatalogModel[];
  defaultModelId: string;
  /** Promo models (ADR 0009), which users can no longer pick. */
  promoModelIds: string[];
  /** Models the user's plan leaves out: a saved pick of one asks for another. */
  lockedModelIds: string[];
  /** The admin's Auto pool (#322), so the composer offers the model Auto would pick. */
  autoModelIds?: readonly string[];
}

/**
 * The catalog users pick from: the admin's in /admin, live (a removed model
 * leaves open pickers at once), else the env provider's. Never routes or
 * prices. Undefined while loading.
 */
const usePlatformCatalog = () => {
  const saved = useQuery(api.platformCatalog.getForUsers);
  return saved === undefined ? undefined : (saved ?? envCatalog(platformProviderId()));
};

export const platformModels = (
  fullCatalog: {
    models: readonly (PublicCatalogModel & { hidden?: boolean })[];
    defaultModelId: string;
    autoModelIds?: readonly string[];
  },
  freeLimited = false,
): PlatformModels => {
  const catalog = planCatalog(fullCatalog, "free", freeLimited);
  const models = pickableModels(catalog.models);
  const promo = promoModelIds(catalog.models);
  const lockedModelIds = pickableModels(fullCatalog.models)
    .filter((model) => !models.includes(model))
    .map((model) => model.id);
  // Auto (#322) is offered only when the catalog has a model it routes builds to.
  if (!autoRouteModel(models, "build", catalog.autoModelIds)) {
    return { models, defaultModelId: catalog.defaultModelId, promoModelIds: promo, lockedModelIds, autoModelIds: catalog.autoModelIds };
  }
  return {
    models: [AUTO_MODEL, ...models],
    // Resolved before Auto joins the list, so a fallback default is never Auto.
    defaultModelId: resolveCatalogModel({ models, defaultModelId: catalog.defaultModelId }, undefined).id,
    promoModelIds: promo,
    lockedModelIds,
    autoModelIds: catalog.autoModelIds,
  };
};

/**
 * The models the user may pick (ADR 0010): everyone's, so a stored promo
 * choice falls back instead of being refused on every send. On Free, once
 * billing is rolled out, only what the plan runs. Undefined while the catalog
 * is loading.
 */
export const usePlatformModels = (): PlatformModels | undefined => {
  const catalog = usePlatformCatalog();
  const freeLimited = useFreeLimited();
  return catalog && platformModels(catalog, freeLimited);
};

/** `usePlatformModels` for pickers: the env provider's catalog until the catalog loads. */
export const usePlatformModelsOrCatalog = (): PlatformModels =>
  platformModels(usePlatformCatalog() ?? envCatalog(platformProviderId()), useFreeLimited());

/**
 * `getPreferences` answers `DEFAULT_AGENT_MODEL_ID` for a user who saved no
 * default. When the plan leaves that model out, they get the platform default:
 * never ask about a pick they didn't make.
 */
export const isUnsavedLockedDefault = (
  { defaultKeyId, defaultModelId }: { defaultKeyId: string | null; defaultModelId: string },
  platform: Pick<PlatformModels, "lockedModelIds"> | undefined,
) =>
  !defaultKeyId &&
  defaultModelId === DEFAULT_AGENT_MODEL_ID &&
  platform?.lockedModelIds.includes(defaultModelId) === true;

export const useRemoveAiProviderKey = () => useMutation(api.aiProviders.remove);

/** How many pictures the agent may make on a key in one run; 0 is off. */
export const useSetImagesPerRun = () => useMutation(api.aiProviders.setImagesPerRun);

/** The default model; no `defaultKeyId` means the Codenaya platform key. */
export const useAiPreferences = () => useQuery(api.aiProviders.getPreferences);

export const useSetAiPreferences = () =>
  useMutation(api.aiProviders.setPreferences);

export interface AddAiProviderKeyInput {
  provider: (typeof AI_PROVIDER_IDS)[number];
  apiKey: string;
  label?: string;
  baseUrl?: string;
  modelIds?: string[];
}

/** Tests the key with the provider, then stores it sealed. */
export const addAiProviderKey = (input: AddAiProviderKeyInput) =>
  ky.post("/api/ai-providers", { json: input, timeout: 30_000 }).json();

/** Re-tests a stored key; the route records the outcome on the key. */
export const testAiProviderKey = (keyId: Id<"aiProviderKeys">) =>
  ky.post(`/api/ai-providers/${keyId}/test`, { timeout: 30_000 }).json();

/** Signs out at OpenAI and deletes the tokens. `revoked: false` when OpenAI didn't confirm its part. */
export const disconnectChatGpt = () =>
  ky.post("/api/ai-providers/chatgpt/disconnect", { timeout: 60_000 }).json<{ revoked: boolean }>();

const FALLBACK_MESSAGE = "Something went wrong. Please try again.";

/**
 * The message to show for a failed `/api/ai-providers` call. The routes write
 * errors for users (rejected key, unsafe URL, rate limit) and never echo the
 * key, so their text is shown as is.
 */
export const aiProviderRequestError = async (error: unknown) => {
  if (error instanceof HTTPError) {
    const body = await error.response
      .json<{ error?: string }>()
      .catch(() => ({ error: undefined }));
    return body.error ?? FALLBACK_MESSAGE;
  }
  return FALLBACK_MESSAGE;
};
