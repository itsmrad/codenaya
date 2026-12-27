import { createOpenAI } from "@ai-sdk/openai";

import { convex } from "@/lib/convex-client";
import { KEY_FAILURE_SUFFIX } from "@/features/conversations/failed-run-reply";
import type { RunEnding } from "@/features/conversations/run-ending";

import { api } from "../../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../../convex/_generated/dataModel";
import { CHATGPT_PROVIDER } from "../../registry";
import { beforeInference } from "../active-gate";
import { buildAgentKitModel } from "../agentkit-model";
import { relayUrl } from "../model-relay";
import { ProviderKeyError } from "../provider-key-error";
import { RELAY_CLAIM_HEADER, RELAY_FAILED, sealForRelay, signRelayClaim } from "../relay-claim";
import { StreamAssemblyError, createStreamAssembler } from "../stream-assembler";
import { type ChatGptAccess, chatGptAccess } from "./access";
import { PLAN_FAILURE_TEXTS, type PlanFailure, chatGptFailure, planFailure } from "./failures";
import { ChatGptSignedOutError } from "./oauth";
import { toResponsesRequest } from "./responses-request";

/** Models that run on a user's ChatGPT plan (ADR 0025). */

const RECONNECT = "Reconnect it in [Settings → AI providers](/settings/ai-providers) and try again.";

/** The reply of a run its plan stopped. It names no switch to Codenaya's models, because there is none. */
export const planFailureReply = (failure: PlanFailure) =>
  [PLAN_FAILURE_TEXTS[failure], failure === "sign_in" && RECONNECT, KEY_FAILURE_SUFFIX].filter(Boolean).join(" ");

export const PLAN_FAILURE_ENDINGS: Record<PlanFailure, RunEnding> = {
  limit: "plan_limit",
  sign_in: "key",
  not_eligible: "key",
  unsupported: "refused",
  unavailable: "error",
};

/** The same for an editor request. */
const planFailureNote = (failure: PlanFailure) =>
  failure === "sign_in" ? `${PLAN_FAILURE_TEXTS.sign_in} Reconnect it in Settings → AI providers.` : PLAN_FAILURE_TEXTS[failure];

/** Said outside a run about a key that is marked invalid. */
export const keyInvalidNote = ({ provider, label }: Pick<Doc<"aiProviderKeys">, "provider" | "label">) =>
  provider === CHATGPT_PROVIDER
    ? planFailureNote("sign_in")
    : `Your ${label} key was rejected by the provider. Update it in Settings → AI providers.`;

/** What stopped a call the relay made on a plan, or undefined for any other error. */
export const planFailureOf = (error: unknown): PlanFailure | undefined => {
  const message = error instanceof Error ? error.message : "";
  return message.startsWith(RELAY_FAILED) ? planFailure(message.slice(RELAY_FAILED.length + 2)) : undefined;
};

/** The row for a run, only while its project's owner has it. */
export const readForRun = (args: { internalKey: string; keyId: Id<"aiProviderKeys">; projectId: Id<"projects"> }) =>
  () => convex.query(api.system.getAiProviderKeyForRun, args);

/** Resolves nowhere: a request that didn't get the relay's address can't reach anyone. */
const NOWHERE = "https://model-relay.invalid/v1";

/**
 * The AgentKit model for a run. Right before each inference it gets a token and hands it,
 * encrypted, to the relay with the request; the run itself never holds one.
 */
export function chatGptRunModel({ internalKey, read, model }: {
  internalKey: string;
  read: () => Promise<Doc<"aiProviderKeys"> | null>;
  model: string;
}) {
  const base = buildAgentKitModel({ provider: CHATGPT_PROVIDER, apiKey: "none", baseUrl: NOWHERE, model });
  const onCall = base.onCall as ((adapter: unknown, body: unknown) => void) | undefined;
  return {
    ...base,
    onCall(adapter: { url?: unknown; headers?: Record<string, string> }, body: unknown) {
      onCall?.(adapter, body);
      // Inngest serializes both only after the gate's check, so they can still change (as in `createRelayTurns`).
      const url = new URL(String(adapter.url));
      const headers = { ...adapter.headers };
      adapter.url = url;
      adapter.headers = headers;
      beforeInference(async ({ messageId, lastTry }) => {
        // First: without a relay there is no ChatGPT sign-in either, and it says so.
        const { accessToken, apiUrl } = await chatGptAccess({ internalKey, read }).catch((error: unknown) => {
          // The inference gate ends the run with this as its reply.
          throw error instanceof ChatGptSignedOutError ? new ProviderKeyError(planFailureReply("sign_in")) : error;
        });
        headers[RELAY_CLAIM_HEADER] = await signRelayClaim({
          messageId, provider: CHATGPT_PROVIDER, apiUrl, lastTry, token: await sealForRelay(accessToken, messageId, internalKey),
        }, internalKey);
        url.href = relayUrl()!;
      });
    },
  } as unknown as ReturnType<typeof buildAgentKitModel>;
}

/** Answers an AI SDK Chat Completions request on the plan: sends it as a Responses stream and reads that to its end. */
const planFetch = (access: (refused?: string) => Promise<ChatGptAccess>): typeof fetch => async (_url, init) => {
  const body = JSON.stringify(toResponsesRequest(JSON.parse(String(init?.body))));
  const send = async (refused?: string) => {
    const { accessToken, apiUrl, secretRef } = await access(refused);
    const response = await fetch(`${apiUrl}/responses`, {
      method: "POST", body, signal: init?.signal, redirect: "error",
      headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    });
    return { response, secretRef };
  };
  let { response, secretRef } = await send();
  if (response.status === 401) ({ response, secretRef } = await send(secretRef));
  if (!response.ok || !response.body) {
    const { error } = ((await response.json().catch(() => null)) ?? {}) as { error?: unknown };
    throw new ProviderKeyError(planFailureNote(planFailure(chatGptFailure(error, response.status).code)));
  }
  const assembler = createStreamAssembler("openai-responses");
  try {
    const reader = response.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) assembler.push(part.value);
    return new Response(assembler.finish(), { headers: { "content-type": "application/json" } });
  } catch (error) {
    if (!(error instanceof StreamAssemblyError)) throw error;
    const failure = error.code === "provider_error" ? planFailure(chatGptFailure(error.providerError).code) : "unavailable";
    throw new ProviderKeyError(planFailureNote(failure));
  }
};

/** The AI SDK model for one request of the editor. Its token stays in this process. */
export const chatGptEditorModel = ({ internalKey, userId, model }: { internalKey: string; userId: string; model: string }) =>
  createOpenAI({
    apiKey: "none",
    baseURL: NOWHERE,
    fetch: planFetch((refused) => chatGptAccess({
      internalKey, refused, read: () => convex.query(api.aiProviders.getChatGpt, { internalKey, userId }),
    }).catch((error: unknown) => {
      throw error instanceof ChatGptSignedOutError ? new ProviderKeyError(planFailureNote("sign_in")) : error;
    })),
  }).chat(model);
