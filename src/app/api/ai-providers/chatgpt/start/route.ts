import { CHATGPT_PROVIDER } from "@/features/ai-providers/registry";
import { CHATGPT_OFF_MESSAGE, openTokens } from "@/features/ai-providers/server/chatgpt/access";
import { chatGptConfig } from "@/features/ai-providers/server/chatgpt/config";
import { startSignIn } from "@/features/ai-providers/server/chatgpt/oauth";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { getSecretSealer, secretContext } from "@/features/integrations/server/crypto";
import { convex } from "@/lib/convex-client";
import { OAUTH_START_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../../convex/_generated/api";

/**
 * POST /api/ai-providers/chatgpt/start
 *
 * First leg of "Continue with ChatGPT" (ADR 0025), for a first sign-in and to reconnect. Returns
 * the address for the popup. It can hold the user's last ID token, so it is never logged.
 */

const SIGN_IN_MS = 10 * 60_000;

const jsonError = (error: string, status: number) => Response.json({ ok: false, error }, { status });

export async function POST() {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const config = chatGptConfig();
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!config || !internalKey) return jsonError(CHATGPT_OFF_MESSAGE, 404);

  const rateLimit = checkRateLimit(userId, OAUTH_START_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  try {
    const row = await convex.query(api.aiProviders.getChatGpt, { internalKey, userId });
    const known = row?.chatgpt && {
      clientId: row.chatgpt.clientId,
      // Only a hint: without it the user picks the account themselves.
      idToken: await openTokens(row).then(({ idToken }) => idToken, () => undefined),
      email: row.maskedPreview.includes("@") ? row.maskedPreview : undefined,
    };
    const { state, pending, authorizationUrl } = startSignIn(config, known);
    const sealed = await getSecretSealer().seal(JSON.stringify(pending), secretContext("oauthFlowStates", state, "pkce"));
    await convex.mutation(api.system.createOauthFlowState, {
      internalKey, state, userId, ...sealed,
      providerId: CHATGPT_PROVIDER,
      serverUrl: config.apiUrl,
      redirectUri: config.redirectUri,
      authServerUrl: new URL(authorizationUrl).origin,
      expiresAt: Date.now() + SIGN_IN_MS,
    });
    return Response.json({ ok: true, authorizationUrl });
  } catch (error) {
    console.error("[chatgpt/start] could not start a sign-in", error);
    return jsonError("Could not start the sign-in. Please try again.", 500);
  }
}
