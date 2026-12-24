import { convex } from "@/lib/convex-client";

import {
  type PlatformProviderId,
  type RoutedCatalog,
  type RoutedModel,
  envCatalog,
  platformProviderId,
} from "../platform";
import { createHmac } from "node:crypto";

import { buildAgentKitModel } from "./agentkit-model";
import { FAKE_PROVIDER_KEY, FAKE_PROVIDER_PATH, FAKE_TOKEN_HEADER, FAKE_TOKEN_PURPOSE } from "./fake-provider";
import { buildAiSdkModel } from "./ai-sdk-model";
import { api } from "../../../../convex/_generated/api";
import { AI_NOT_CONFIGURED_MESSAGE } from "@/features/conversations/failed-run-reply";

/**
 * Codenaya's own models, each on its catalog route's provider (ADR 0010): the
 * admin's catalog in /admin, else `NEXT_PUBLIC_AI_PROVIDER`'s curated one
 * (ADR 0005). Every run takes its provider from the route it resolved, never
 * the env alone. Server only: this is the one place that reads the platform keys.
 * They never reach the client, a step result or a log. Through Convex they only pass, as the
 * header of a call the model relay makes (ADR 0019).
 *
 * Keys are read at call time, not module load, so importing this file never
 * fails when one is absent (that would break `next build`).
 */

/** The env var holding each provider's platform key. */
export const PLATFORM_KEY_ENV: Record<PlatformProviderId, string> = {
  openrouter: "OPENROUTER_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  groq: "GROQ_API_KEY",
};

export { AI_NOT_CONFIGURED_MESSAGE };

/** The provider's platform key, or null when its variable isn't set. Quiet. */
export const platformKeyOrNull = (provider: PlatformProviderId) =>
  process.env[PLATFORM_KEY_ENV[provider]]?.trim() || null;

/**
 * The catalog platform requests are routed with: the admin's, else the env
 * provider's curated one. One Convex read.
 */
export async function platformCatalog(internalKey: string): Promise<RoutedCatalog> {
  const saved = await convex.query(api.platformCatalog.getForServer, { internalKey });
  return saved ?? envCatalog(platformProviderId());
}

/** True when the provider has a key. Lets callers refuse cleanly rather than throw. */
export function isPlatformConfigured(provider: PlatformProviderId): boolean {
  if (platformKeyOrNull(provider)) return true;
  console.error(
    `[ai-provider] ${PLATFORM_KEY_ENV[provider]} is not set, so platform AI on ${provider} is unavailable.`,
  );
  return false;
}

/** The provider's key. Throws, naming the variable to set. */
export function readPlatformApiKey(provider: PlatformProviderId): string {
  const apiKey = platformKeyOrNull(provider);
  if (!apiKey) {
    throw new Error(
      `${PLATFORM_KEY_ENV[provider]} is not configured. Add it to .env.local and ` +
        "to the deployment environment.",
    );
  }
  // THROWAWAY BRANCH, never merge: no real provider can be called with a platform key.
  if (apiKey !== FAKE_PROVIDER_KEY) throw new Error("This test branch only takes the fake provider key");
  return apiKey;
}

/**
 * AgentKit model for an agent run, on a route's provider and its model id.
 *
 * @param temperature Omitted for models that reject it — some reasoning models
 * error on a non-default temperature rather than ignoring it.
 */
export function platformAgentModel(
  provider: PlatformProviderId,
  providerModelId: string,
  temperature?: number,
) {
  const model = buildAgentKitModel({
    provider,
    apiKey: readPlatformApiKey(provider),
    model: providerModelId,
    temperature,
  });
  // THROWAWAY BRANCH, never merge: a direct call goes to the fake provider too. A relayed one gets its address in Convex.
  const onCall = model.onCall as ((adapter: unknown, body: unknown) => void) | undefined;
  return {
    ...model,
    onCall(adapter: { url?: unknown; headers?: Record<string, string> }, body: unknown) {
      onCall?.(adapter, body);
      const path = provider === "anthropic" ? "/messages" : "/chat/completions";
      adapter.url = new URL(`${FAKE_PROVIDER_PATH}${path}`, process.env.NEXT_PUBLIC_CONVEX_SITE_URL);
      const token = createHmac("sha256", process.env.CODENAYA_CONVEX_INTERNAL_KEY!).update(FAKE_TOKEN_PURPOSE).digest("hex");
      adapter.headers = { ...adapter.headers, [FAKE_TOKEN_HEADER]: token };
    },
  } as unknown as typeof model;
}

/**
 * AI SDK model for the editor AI routes. Editor tasks are short and
 * latency-sensitive, so they run on the catalog's utility model (`utilityModel`).
 */
export function platformEditorModel(
  { provider, providerModelId }: Pick<RoutedModel, "provider" | "providerModelId">,
  thinking?: boolean,
) {
  return buildAiSdkModel({
    provider,
    apiKey: readPlatformApiKey(provider),
    model: providerModelId,
    thinking,
  });
}
