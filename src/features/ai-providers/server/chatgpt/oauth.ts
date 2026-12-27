import { createHash, randomBytes } from "node:crypto";

import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { z } from "zod";

import { MAX_MODEL_ID_LENGTH, type ProviderModel } from "../../registry";
import { type ChatGptConfig, PLAN_SCOPE } from "./config";

/**
 * OpenAI's side of "Continue with ChatGPT": sign-in, refresh, sign-out and the account's models
 * (developers.openai.com/siwc, read 2026-12-27). Errors never quote OpenAI's answer.
 */

const ISSUER = "https://auth.openai.com";
const AUTHORIZE_URL = `${ISSUER}/api/accounts/authorize`;
const TOKEN_URL = `${ISSUER}/api/accounts/oauth/token`;
const REVOKE_URL = `${ISSUER}/api/accounts/oauth/revoke`;

/** What an open-source app calls itself until its first sign-in has registered it. */
const UNREGISTERED_CLIENT = "dynamic_agent_client";
const APP_NAME = "Codenaya";
const TIMEOUT_MS = 10_000;

const jwks = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));

/** The user's to read. */
export class ChatGptSignInError extends Error {}

/** OpenAI ended this sign-in: only a new one helps. */
export class ChatGptSignedOutError extends Error {}

export interface ChatGptTokens {
  accessToken: string;
  refreshToken: string;
  idToken: string;
}

/** Kept, sealed, between the two legs of a sign-in. */
export interface PendingSignIn {
  verifier: string;
  nonce: string;
  /** Unset for a first sign-in that registers the client. */
  clientId?: string;
}

const random = () => randomBytes(32).toString("base64url");

/** `known`: the account that is connected already, for signing in to it again. */
export function startSignIn(config: ChatGptConfig, known?: { clientId: string; idToken?: string; email?: string }) {
  const state = random();
  const pending: PendingSignIn = {
    verifier: random(), nonce: random(), clientId: config.mode === "hosted" ? config.clientId : known?.clientId,
  };
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: pending.clientId ?? UNREGISTERED_CLIENT,
    response_type: "code",
    redirect_uri: config.redirectUri,
    scope: config.scopes,
    resource: config.apiUrl,
    state,
    nonce: pending.nonce,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(pending.verifier).digest("base64url"),
    ...(config.mode === "local" && {
      ext_agent_host_id: config.hostId,
      ...(!pending.clientId && { agent_name_hint: APP_NAME }),
    }),
    ...(known?.idToken && { id_token_hint: known.idToken }),
    ...(known?.email && { login_hint: known.email }),
  }).toString();
  return { state, pending, authorizationUrl: url.href };
}

const post = (config: ChatGptConfig | null, url: string, clientId: string, fields: Record<string, string>) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      ...fields,
      client_id: clientId,
      ...(config?.mode === "hosted" && config.clientId === clientId && config.clientSecret && { client_secret: config.clientSecret }),
    }),
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

const tokenReply = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  expires_in: z.number().positive(),
  scope: z.string().optional(),
});

const errorCode = async (response: Response) => {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  const code = typeof body?.error === "object" ? (body.error as { code?: unknown } | null)?.code : body?.error;
  return typeof code === "string" ? code : undefined;
};

export interface SignedIn {
  tokens: ChatGptTokens;
  subject: string;
  email?: string;
  clientId: string;
  accessExpiresAt: number;
}

/** Ends a sign-in: checks the callback, trades its code for tokens and checks who signed in. */
export async function finishSignIn(config: ChatGptConfig, pending: PendingSignIn, callback: URLSearchParams): Promise<SignedIn> {
  // Another server's answer, sent here to have its code used (RFC 9207).
  const issuer = callback.get("iss");
  if (issuer && issuer !== ISSUER) throw new ChatGptSignInError("The answer didn't come from OpenAI. Please start again.");
  const code = callback.get("code");
  const issued = callback.get("client_id") ?? undefined;
  const clientId = pending.clientId ?? issued;
  if (!code || !clientId || clientId === UNREGISTERED_CLIENT || (issued && issued !== clientId)) {
    throw new ChatGptSignInError("OpenAI's answer was incomplete. Please start again.");
  }

  const response = await post(config, TOKEN_URL, clientId, {
    grant_type: "authorization_code", code, code_verifier: pending.verifier,
    redirect_uri: config.redirectUri, resource: config.apiUrl,
  });
  if (!response.ok) {
    console.error("[chatgpt] code exchange refused", { status: response.status, code: await errorCode(response) });
    throw new ChatGptSignInError("OpenAI didn't accept the sign-in. Please start again.");
  }
  const reply = tokenReply.safeParse(await response.json().catch(() => null));
  if (!reply.success || !reply.data.id_token) throw new ChatGptSignInError("OpenAI's answer was incomplete. Please start again.");
  const { access_token, refresh_token, id_token, expires_in, scope } = reply.data;

  const account = await verifyIdToken(id_token, clientId, pending.nonce);
  if (!scope?.split(" ").includes(PLAN_SCOPE) || !refresh_token) {
    // Nothing of it is kept, so the session shouldn't go on either.
    if (refresh_token) await revoke(clientId, refresh_token, config);
    throw new ChatGptSignInError("You're signed in, but Codenaya may not use your ChatGPT plan. Connect again and allow it.");
  }
  return {
    tokens: { accessToken: access_token, refreshToken: refresh_token, idToken: id_token },
    ...account,
    clientId,
    accessExpiresAt: Date.now() + expires_in * 1000,
  };
}

async function verifyIdToken(idToken: string, clientId: string, nonce: string) {
  try {
    const { payload } = await jwtVerify(idToken, jwks, {
      issuer: ISSUER, audience: clientId, algorithms: ["RS256"], requiredClaims: ["sub", "exp", "iat"],
    });
    if (payload.nonce === nonce && payload.sub) {
      return { subject: payload.sub, email: typeof payload.email === "string" ? payload.email : undefined };
    }
  } catch (error) {
    // The code names the check that failed, never the token.
    console.error("[chatgpt] ID token refused", { code: error instanceof errors.JOSEError ? error.code : "unreachable" });
  }
  throw new ChatGptSignInError("The sign-in couldn't be verified. Please start again.");
}

/** What OpenAI answers a refresh with once the sign-in is over. */
const SIGNED_OUT_CODES = [
  "invalid_grant", "invalid_refresh_token", "token_expired",
  "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused",
];

/** New tokens for old ones. The old refresh token is dead afterwards. */
export async function refreshTokens(config: ChatGptConfig, clientId: string, tokens: ChatGptTokens) {
  const response = await post(config, TOKEN_URL, clientId, {
    grant_type: "refresh_token", refresh_token: tokens.refreshToken, resource: config.apiUrl,
  });
  if (!response.ok) {
    const code = await errorCode(response);
    console.warn("[chatgpt] refresh refused", { status: response.status, code });
    if (code && SIGNED_OUT_CODES.includes(code)) throw new ChatGptSignedOutError("The ChatGPT sign-in has ended");
    throw new Error("ChatGPT's sign-in could not be renewed");
  }
  const reply = tokenReply.safeParse(await response.json().catch(() => null));
  if (!reply.success) throw new Error("ChatGPT's sign-in could not be renewed");
  const { access_token, refresh_token, id_token, expires_in } = reply.data;
  return {
    tokens: {
      accessToken: access_token,
      refreshToken: refresh_token ?? tokens.refreshToken,
      idToken: id_token ?? tokens.idToken,
    },
    accessExpiresAt: Date.now() + expires_in * 1000,
  };
}

const REVOKE_WAITS_MS = [0, 500, 1500];

/** Ends the session at OpenAI. False when that could not be confirmed. Never throws. */
export async function revoke(clientId: string, refreshToken: string, config: ChatGptConfig | null = null): Promise<boolean> {
  for (const wait of REVOKE_WAITS_MS) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const { ok, status } = await post(config, REVOKE_URL, clientId, { token: refreshToken, token_type_hint: "refresh_token" });
      if (ok) return true;
      if (status < 500 && status !== 429) break;
    } catch {
      // Not reached: once more.
    }
  }
  console.warn("[chatgpt] sign-out could not be confirmed");
  return false;
}

const listedModel = z.object({
  slug: z.string().min(1).max(MAX_MODEL_ID_LENGTH), display_name: z.string().min(1).max(200), visibility: z.literal("list"),
});
const modelList = z.object({ models: z.array(z.unknown()) });

/** The account's models in OpenAI's order. "unauthorized" when it doesn't take the token. */
export async function listModels(apiUrl: string, accessToken: string): Promise<ProviderModel[] | "unauthorized"> {
  const response = await fetch(`${apiUrl}/models`, {
    headers: { authorization: `Bearer ${accessToken}` }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 401) return "unauthorized";
  if (!response.ok) throw new Error(`ChatGPT's models could not be read (HTTP ${response.status})`);
  const list = modelList.safeParse(await response.json().catch(() => null));
  if (!list.success) throw new Error("ChatGPT's models could not be read");
  return list.data.models.flatMap((entry) => {
    const model = listedModel.safeParse(entry);
    return model.success ? [{ id: model.data.slug, label: model.data.display_name }] : [];
  });
}
