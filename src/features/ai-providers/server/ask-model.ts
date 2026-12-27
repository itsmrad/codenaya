import { NoObjectGeneratedError, generateObject } from "ai";
import type { z } from "zod";

import { type TokenUsage, costUsd, textTokens } from "@/features/billing/credits";
import { convex } from "@/lib/convex-client";

import { resolveCatalogModel } from "../platform";
import { CHATGPT_PROVIDER } from "../registry";
import { buildAiSdkModel } from "./ai-sdk-model";
import { chatGptEditorModel, keyInvalidNote } from "./chatgpt/plan-model";
import { platformCatalog, platformEditorModel } from "./platform-model";
import { ProviderKeyError, type RunModelChoice, isProviderKeyRejection } from "./resolve-run-model";
import { openProviderKey } from "./sealed-key";
import { api } from "../../../../convex/_generated/api";

/** Under the asking route's 120 s, so it can still answer and tidy up. */
const TIMEOUT_MS = 100_000;

/** Room for a model that thinks first, and the most one answer can cost. */
const MAX_OUTPUT_TOKENS = 8_000;

const settingsHint = "Update it in Settings → AI providers.";

/** What a call on the platform's key cost. Unset on the user's own key. */
export interface ModelCharge {
  modelId: string;
  costUsd: number;
}

async function modelFor({ internalKey, userId, choice }: { internalKey: string; userId: string; choice: RunModelChoice }) {
  if (!choice.keyId) {
    const entry = resolveCatalogModel(await platformCatalog(internalKey), choice.modelId);
    return { model: platformEditorModel(entry), pricing: entry.pricing, key: null };
  }
  const key = await convex.query(api.system.getAiProviderKeyForUser, { internalKey, keyId: choice.keyId, userId });
  if (!key) throw new ProviderKeyError(`The AI provider key of this run no longer exists. ${settingsHint}`);
  if (key.status === "invalid") {
    throw new ProviderKeyError(keyInvalidNote(key));
  }
  if (key.provider === CHATGPT_PROVIDER) {
    return { model: chatGptEditorModel({ internalKey, userId, model: choice.modelId }), pricing: undefined, key };
  }
  const apiKey = await openProviderKey(key);
  return {
    model: buildAiSdkModel({ provider: key.provider, apiKey, baseUrl: key.baseUrl, model: choice.modelId }),
    pricing: undefined,
    key,
  };
}

/**
 * One question to a model outside an agent run, answered as `schema`. `choice`
 * must come from `requireModelChoice`, which checks the plan, the credits and the
 * spend limits; the caller records `charge`. `answer` is null when the model's
 * reply didn't fit the schema: it still used tokens.
 *
 * Throws `ProviderKeyError` when the user's key can't be used. As in a run,
 * that never switches to the platform's key.
 */
export async function askModel({
  schema,
  prompt,
  ...args
}: {
  internalKey: string;
  userId: string;
  choice: RunModelChoice;
  schema: z.ZodType;
  prompt: string;
}): Promise<{ answer: unknown; charge?: ModelCharge }> {
  const { model, pricing, key } = await modelFor(args);
  const chargeFor = (used: { inputTokens?: number; outputTokens?: number } | undefined, reply: unknown): ModelCharge | undefined => {
    if (key) return undefined;
    // A provider that reports no usage is charged by the length of the text.
    const usage: TokenUsage = {
      inputTokens: used?.inputTokens ?? textTokens(prompt),
      outputTokens: used?.outputTokens ?? textTokens(reply),
    };
    return { modelId: args.choice.modelId, costUsd: pricing ? costUsd(pricing, usage) : 0 };
  };

  try {
    const { object, usage } = await generateObject({
      model,
      output: "object",
      schema,
      prompt,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { answer: object, charge: chargeFor(usage, object) };
  } catch (error) {
    if (NoObjectGeneratedError.isInstance(error)) {
      return { answer: null, charge: chargeFor(error.usage, error.text) };
    }
    if (!key || !isProviderKeyRejection(error)) throw error;
    await convex.mutation(api.system.updateAiProviderKeyStatus, {
      internalKey: args.internalKey,
      keyId: key._id,
      userId: key.userId,
      status: "invalid",
      statusMessage: "The provider rejected this key while it read a run's changes.",
    });
    throw new ProviderKeyError(`Your ${key.label} key was rejected by the provider. ${settingsHint}`);
  }
}
