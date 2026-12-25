import { convex } from "@/lib/convex-client";

import {
  type PlatformProviderId,
  type RoutedCatalog,
  type RoutedModel,
  envCatalog,
  platformProviderId,
} from "../platform";
import { AI_PROVIDERS } from "../registry";
import { ANTHROPIC_MAX_TOKENS, buildAgentKitModel } from "./agentkit-model";
import { buildAiSdkModel } from "./ai-sdk-model";
import { RELAY_FAILED } from "./relay-claim";
import { KEY_REFUSED_STATUSES, keyRefusalStatus } from "./test-connection";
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

/** For the operator only: users get `AI_NOT_CONFIGURED_MESSAGE`. */
const logRefusal = (status: number) =>
  console.error(`[ai-provider] The provider refused the platform's own key with HTTP ${status}. Check the key's limit and the account behind it.`);

/**
 * Whether the provider refuses the platform's key now. Inngest retries a failed
 * inference for minutes whatever its status and only then tells the run, so a
 * run asks here: at its start for free (OpenRouter only), and before a retry with
 * `probeModel`, which costs the platform one token. False without a clear refusal.
 */
export async function platformKeyRefused(provider: PlatformProviderId, probeModel?: string): Promise<boolean> {
  const apiKey = platformKeyOrNull(provider);
  const status = apiKey && (await keyRefusalStatus({ provider, apiKey, model: probeModel }));
  if (!status) return false;
  logRefusal(status);
  return true;
}

const REFUSED_CALL = new RegExp(`(?:status code|${RELAY_FAILED}): (${KEY_REFUSED_STATUSES.join("|")})\\b`);

/** Whether a call on the platform's key failed because the provider refuses the key: the AI SDK's error, Inngest's or the relay's. */
export function isPlatformKeyRefusal(error: unknown): boolean {
  const { statusCode, message } = (error ?? {}) as { statusCode?: unknown; message?: unknown };
  const status = Number(statusCode ?? REFUSED_CALL.exec(String(message))?.[1]);
  if (!KEY_REFUSED_STATUSES.includes(status)) return false;
  logRefusal(status);
  return true;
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
  return apiKey;
}

/**
 * The output cap of a platform call, thinking included: the one Anthropic gets,
 * on the listed OpenRouter and OpenAI models, which can all write that much. A
 * model only the admin's catalog has may not, and OpenRouter would then find no
 * provider for it; Groq's share their context with the reply. Those keep their own.
 */
const platformMaxTokens = (provider: PlatformProviderId, model: string) =>
  (provider === "openrouter" || provider === "openai") && AI_PROVIDERS[provider].models.some(({ id }) => id === model)
    ? ANTHROPIC_MAX_TOKENS
    : undefined;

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
  return buildAgentKitModel({
    provider,
    apiKey: readPlatformApiKey(provider),
    model: providerModelId,
    temperature,
    maxTokens: platformMaxTokens(provider, providerModelId),
  });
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
