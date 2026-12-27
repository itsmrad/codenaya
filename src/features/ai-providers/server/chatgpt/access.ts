import { nanoid } from "nanoid";

import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Doc } from "../../../../../convex/_generated/dataModel";
import { openProviderKey, sealProviderKey } from "../sealed-key";
import { type ChatGptConfig, chatGptConfig } from "./config";
import { type ChatGptTokens, ChatGptSignedOutError, listModels, refreshTokens } from "./oauth";

/**
 * A working access token for a connected ChatGPT account. OpenAI's refresh tokens work once, so
 * a refresh is made under a lease on the row: of two runs that need one, the other waits for the
 * tokens the first one stores.
 */

/** Longer than a request to the relay waits to be made. */
const REFRESH_BEFORE_MS = 10 * 60_000;
/** Outlives a refresh with its slowest answer. */
const LEASE_MS = 30_000;
const WAIT_MS = 500;
const MAX_WAITS = LEASE_MS / WAIT_MS + 10;

type Row = Doc<"aiProviderKeys">;

/** Said when this server has no ChatGPT sign-in (any more). */
export const CHATGPT_OFF_MESSAGE = "ChatGPT plans can't be used on this server.";

export const openTokens = async (row: Row) => JSON.parse(await openProviderKey(row)) as ChatGptTokens;

export async function sealTokens(tokens: ChatGptTokens) {
  const { secretRef, kekProvider, kekKeyId, wrappedDek, ciphertext, iv, authTag } = await sealProviderKey(JSON.stringify(tokens));
  return { secretRef, kekProvider, kekKeyId, wrappedDek, ciphertext, iv, authTag };
}

export interface ChatGptAccess {
  accessToken: string;
  apiUrl: string;
  /** The tokens this one came with, to ask for newer ones. */
  secretRef: string;
}

/**
 * `read` returns the row, or null once it is gone or not the caller's any more. `refused`: the
 * `secretRef` whose token OpenAI just turned down. Throws `ChatGptSignedOutError` when only a new
 * sign-in helps; any other error may pass.
 */
export async function chatGptAccess(
  { internalKey, read, refused }: { internalKey: string; read: () => Promise<Row | null>; refused?: string },
): Promise<ChatGptAccess> {
  const config = chatGptConfig();
  if (!config) throw new ChatGptSignedOutError(CHATGPT_OFF_MESSAGE);
  for (let waits = 0; waits < MAX_WAITS; waits += 1) {
    const row = await read();
    if (!row?.chatgpt || row.status === "invalid") throw new ChatGptSignedOutError("The ChatGPT sign-in has ended");
    if (row.secretRef !== refused && row.chatgpt.accessExpiresAt - Date.now() > REFRESH_BEFORE_MS) {
      return { accessToken: (await openTokens(row)).accessToken, apiUrl: config.apiUrl, secretRef: row.secretRef };
    }
    const leaseId = nanoid();
    const claim = await convex.mutation(api.aiProviders.claimChatGptRefresh, {
      internalKey, keyId: row._id, secretRef: row.secretRef, leaseId, leaseMs: LEASE_MS,
    });
    if (claim === "acquired") return await refresh({ config, internalKey, row, clientId: row.chatgpt.clientId, leaseId });
    if (claim === "busy") await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }
  throw new Error("Another refresh of this ChatGPT sign-in took too long");
}

async function refresh({ config, internalKey, row, clientId, leaseId }: {
  config: ChatGptConfig; internalKey: string; row: Row; clientId: string; leaseId: string;
}): Promise<ChatGptAccess> {
  type Outcome = Parameters<typeof convex.mutation<typeof api.aiProviders.endChatGptRefresh>>[1]["outcome"];
  const end = (outcome: Outcome) =>
    convex.mutation(api.aiProviders.endChatGptRefresh, { internalKey, keyId: row._id, leaseId, outcome });
  let renewed;
  try {
    renewed = await refreshTokens(config, clientId, await openTokens(row));
  } catch (error) {
    // The lease ends by itself if this can't be stored.
    await end({ kind: error instanceof ChatGptSignedOutError ? "signed_out" : "failed" }).catch(() => {});
    throw error;
  }
  const sealed = await sealTokens(renewed.tokens);
  const store = () => end({ kind: "refreshed", accessExpiresAt: renewed.accessExpiresAt, ...sealed });
  // The old refresh token is dead: losing these would sign the user out.
  await store().catch(store);
  return { accessToken: renewed.tokens.accessToken, apiUrl: config.apiUrl, secretRef: sealed.secretRef };
}

/**
 * Asks OpenAI whether the sign-in still works, with the free list of models, and stores that
 * list. A token it turns down is renewed once first. False when only a new sign-in helps; an
 * error when OpenAI gave no clear answer.
 */
export async function checkChatGpt({ internalKey, read }: { internalKey: string; read: () => Promise<Row | null> }): Promise<boolean> {
  try {
    let access = await chatGptAccess({ internalKey, read });
    let models = await listModels(access.apiUrl, access.accessToken);
    if (models === "unauthorized") {
      access = await chatGptAccess({ internalKey, read, refused: access.secretRef });
      models = await listModels(access.apiUrl, access.accessToken);
    }
    if (models === "unauthorized") return false;
    const row = await read();
    if (row && models.length && JSON.stringify(row.models) !== JSON.stringify(models)) {
      await convex.mutation(api.aiProviders.setChatGptModels, { internalKey, keyId: row._id, models });
    }
    return true;
  } catch (error) {
    if (error instanceof ChatGptSignedOutError) return false;
    throw error;
  }
}
