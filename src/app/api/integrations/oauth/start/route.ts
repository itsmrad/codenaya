import { requireUserId } from "@/features/auth/server/require-user-id";
import { z } from "zod";

import { getProvider, resolveProviderMcpUrl, hasPreRegisteredClient } from "@/features/integrations/catalog";
import {
  getSecretSealer,
  secretContext,
} from "@/features/integrations/server/crypto";
import { startOAuthFlow } from "@/features/integrations/server/oauth/flow";
import { resolveRedirectUri } from "@/features/integrations/server/oauth/redirect-uri";
import {
  OAUTH_START_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../../convex/_generated/api";
import { Id } from "../../../../../../convex/_generated/dataModel";

/**
 * POST /api/integrations/oauth/start
 *
 * First leg of the OAuth 2.1 flow. Discovers the provider's authorization
 * server, registers a client, persists the sealed PKCE verifier, and returns the
 * URL to send the user to.
 *
 * Returns the URL rather than issuing a 302 so the client can open it in a popup
 * and keep the editor mounted — a full-page redirect out of a project would lose
 * unsaved editor state.
 */

const requestSchema = z.object({
  providerId: z.string().min(1),
  projectId: z.string().optional(),
  connectionId: z.string().optional(),
});

function jsonError(error: string, status: number) {
  return Response.json({ ok: false, error }, { status });
}

export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) {
    return unauthorized;
  }

  // Each attempt performs OAuth discovery and registers a fresh client with the
  // provider, which is slow and something they may throttle against our account
  // rather than the user's.
  const rateLimit = checkRateLimit(userId, OAUTH_START_RATE_LIMIT);
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit);
  }

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    console.error("[oauth/start] CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return jsonError("Server is not configured for integrations", 500);
  }

  const redirect = resolveRedirectUri();
  if (!redirect.ok) {
    // The reason names server env vars, so it belongs in the log, not the UI.
    console.error(`[oauth/start] ${redirect.reason}`);
    return jsonError("OAuth isn't set up for this server yet.", 500);
  }
  const redirectUri = redirect.redirectUri;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be JSON", 400);
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(parsed.error.issues[0]?.message ?? "Invalid request", 400);
  }

  if (parsed.data.projectId) {
    const { notFound } = await requireOwnedProject({
      internalKey,
      userId,
      projectId: parsed.data.projectId,
    });
    if (notFound) return notFound;
  }

  const provider = getProvider(parsed.data.providerId);
  if (!provider) {
    return jsonError(`Unknown provider "${parsed.data.providerId}"`, 400);
  }

  // A pre-registered client (#539) whose env vars are unset leaves OAuth off,
  // matching the hidden option in the UI; the API key path stays.
  if (
    !provider.authModes.includes("oauth") ||
    (provider.preRegisteredClient && !hasPreRegisteredClient(provider))
  ) {
    return jsonError(
      `${provider.displayName} does not support OAuth. Connect it with an API key instead.`,
      400,
    );
  }

  // Reconnect: checked here so a foreign or deleted connection fails before the
  // popup, and again in the callback in case it changed in between.
  const connectionId = parsed.data.connectionId;
  const existing = connectionId
    ? await convex.query(api.system.getConnectionForReconnect, {
        internalKey,
        userId,
        connectionId,
        providerId: provider.id,
        authMode: "oauth",
      })
    : null;
  if (connectionId && !existing) return jsonError("Connection not found", 404);

  const result = await startOAuthFlow({ provider, redirectUri });
  if (!result.ok) {
    // Discovery and client-registration failures are provider-side, not our bug,
    // so 502 rather than 500. The message is already actionable.
    return jsonError(result.error, 502);
  }

  const { start } = result;

  // The PKCE verifier is the secret half of the exchange: a leaked verifier plus
  // an intercepted code is enough to steal the token. It gets the same envelope
  // treatment as the tokens, anchored on `state` — which is generated before the
  // insert, so this is a single write.
  //
  // The client credentials from dynamic registration ride along in the same blob
  // because they are needed together at exchange time and a registration may
  // include a client secret.
  let sealed;
  try {
    sealed = await getSecretSealer().seal(
      JSON.stringify({
        connectionId: existing?._id,
        codeVerifier: start.codeVerifier,
        clientInformation: start.clientInformation,
        // The SDK uses this metadata to select the provider's advertised token
        // endpoint. Without it, the callback falls back to `/token` on the
        // authorization-server origin, which is wrong for many providers.
        authorizationServerMetadata: start.authorizationServerMetadata,
      }),
      secretContext("oauthFlowStates", start.state, "pkce"),
    );
  } catch (error) {
    console.error("[oauth/start] failed to seal flow state", error);
    return jsonError(
      "Could not securely start the authorization flow. Check server configuration.",
      500,
    );
  }

  try {
    await convex.mutation(api.system.createOauthFlowState, {
      internalKey,
      state: start.state,
      userId,
      projectId: parsed.data.projectId as Id<"projects"> | undefined,
      providerId: provider.id,
      serverUrl: resolveProviderMcpUrl(provider, "oauth"),
      redirectUri,
      authServerUrl: start.authorizationServerUrl,
      issuer: start.issuer,
      expiresAt: start.expiresAt,
      ...sealed,
    });
  } catch (error) {
    console.error("[oauth/start] failed to persist flow state", error);
    return jsonError("Could not start the authorization flow", 500);
  }

  return Response.json({
    ok: true,
    authorizationUrl: start.authorizationUrl,
    provider: { id: provider.id, displayName: provider.displayName },
    expiresAt: start.expiresAt,
  });
}
