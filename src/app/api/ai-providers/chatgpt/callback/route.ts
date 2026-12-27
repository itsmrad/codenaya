import { auth } from "@clerk/nextjs/server";

import { ownCallbackUrl } from "@/features/ai-providers/chatgpt-plan";
import { CHATGPT_PROVIDER } from "@/features/ai-providers/registry";
import { CHATGPT_OFF_MESSAGE, sealTokens } from "@/features/ai-providers/server/chatgpt/access";
import { chatGptConfig } from "@/features/ai-providers/server/chatgpt/config";
import { ChatGptSignInError, type PendingSignIn, finishSignIn, listModels, revoke } from "@/features/ai-providers/server/chatgpt/oauth";
import { getSecretSealer, secretContext } from "@/features/integrations/server/crypto";
import { resultPage } from "@/features/integrations/server/oauth/result-page";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../../convex/_generated/api";

/**
 * GET /api/ai-providers/chatgpt/callback
 *
 * Second leg of "Continue with ChatGPT": OpenAI sends the user here with a code. The answer is a
 * page that tells the settings page and closes its window, as for integrations.
 */

const fail = (message: string) => resultPage("error", message);

export async function GET(request: Request) {
  // First: `proxy.ts` ran no Clerk for this one, so `auth()` would throw.
  const ownCallback = ownCallbackUrl(request);
  if (ownCallback) return Response.redirect(ownCallback, 307);

  const { userId } = await auth();
  if (!userId) return fail("Your session expired. Sign in and try connecting again.");

  const config = chatGptConfig();
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!config || !internalKey) return fail(CHATGPT_OFF_MESSAGE);

  const params = new URL(request.url).searchParams;
  const state = params.get("state");
  const flow = state ? await convex.query(api.system.getOauthFlowState, { internalKey, state }) : null;
  if (!flow || flow.providerId !== CHATGPT_PROVIDER) return fail("This sign-in is no longer valid. Please start again.");
  // Used up first, so a code that was intercepted can't be tried again.
  await convex.mutation(api.system.deleteOauthFlowState, { internalKey, stateId: flow._id });
  if (flow.expiresAt <= Date.now()) return fail("This sign-in took too long. Please start again.");
  // Else a victim could be made to connect someone else's account, or the other way round.
  if (flow.userId !== userId) return fail("This sign-in belongs to a different Codenaya account.");
  if (params.has("error")) {
    return fail(params.get("error") === "access_denied"
      ? "ChatGPT wasn't connected, because the access was declined."
      : "OpenAI didn't finish the sign-in. Please start again.");
  }

  try {
    const { kekProvider, kekKeyId, wrappedDek, ciphertext, iv, authTag } = flow;
    const pending = JSON.parse(await getSecretSealer().open(
      { kekProvider, kekKeyId, wrappedDek, ciphertext, iv, authTag }, secretContext("oauthFlowStates", flow.state, "pkce"),
    )) as PendingSignIn;
    // The exchange needs the address the sign-in was started with.
    const { tokens, subject, email, clientId, accessExpiresAt } = await finishSignIn({ ...config, redirectUri: flow.redirectUri }, pending, params);

    const stored = await (async () => {
      const models = await listModels(config.apiUrl, tokens.accessToken);
      if (models === "unauthorized" || models.length === 0) return "no_models";
      return await convex.mutation(api.aiProviders.saveChatGpt, {
        internalKey, userId, subject, clientId, accessExpiresAt, models,
        account: email ?? "ChatGPT account", ...(await sealTokens(tokens)),
      });
    })().catch((error: unknown) => {
      console.error("[chatgpt/callback] could not store the sign-in", error);
      return "failed" as const;
    });
    if (stored === "saved") return resultPage("success", "ChatGPT is connected. You can close this window.");
    // Tokens that aren't kept shouldn't go on working.
    await revoke(clientId, tokens.refreshToken, config);
    return fail(stored === "other_account"
      ? "This is a different ChatGPT account. Disconnect the connected one first."
      : stored === "no_models"
        ? "OpenAI lists no models for this ChatGPT account, so it can't be used here."
        : "Could not save the connection. Please try again.");
  } catch (error) {
    if (error instanceof ChatGptSignInError) return fail(error.message);
    console.error("[chatgpt/callback] sign-in failed", error);
    return fail("OpenAI couldn't be reached. Please try again.");
  }
}
