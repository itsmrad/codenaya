import { createHmac } from "node:crypto";

import { CHATGPT_CALLBACK_PATH } from "../../chatgpt-plan";
import { relayUrl } from "../model-relay";

/**
 * How this server may sign users in to ChatGPT (ADR 0025), from its own settings
 * alone, never from the request:
 *
 * - "hosted": OpenAI approved a client for this site, `CHATGPT_CLIENT_ID`.
 * - "local": no client, and the site runs on this computer. The first sign-in
 *   registers one, as OpenAI allows for open-source apps on a loopback address.
 *
 * Anything else has no ChatGPT sign-in: the interface shows none and the server refuses it.
 */

/** Must be granted, or the account's plan can't be used. */
export const PLAN_SCOPE = "chatgpt.tokens.use.direct";

const DEFAULT_SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const DEFAULT_API_URL = "https://api.openai.com/v1";

interface Shared {
  redirectUri: string;
  scopes: string;
  /** Base of the model requests, and the OAuth `resource` the tokens are for. */
  apiUrl: string;
}

export type ChatGptConfig = Shared & (
  | { mode: "hosted"; clientId: string; clientSecret?: string }
  | { mode: "local"; hostId: string }
);

const setting = (name: string) => process.env[name]?.trim() || undefined;

/** The tokens go there, so nothing but OpenAI's own API is accepted. */
function apiUrl(): string | null {
  try {
    const url = new URL(setting("CHATGPT_API_URL") ?? DEFAULT_API_URL);
    return url.protocol === "https:" && url.hostname.endsWith(".openai.com") ? url.href.replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}

/** The site's own address, when it was given one. A production server without one may be public. */
function siteUrl(): URL | null {
  const address = setting("NEXT_PUBLIC_APP_URL") ?? (process.env.NODE_ENV === "production" ? undefined : "http://localhost:3000");
  try {
    return address ? new URL(address) : null;
  } catch {
    return null;
  }
}

const isLoopback = ({ protocol, hostname }: URL) => protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1");

/** OpenAI wants one opaque id per server that stays the same. Derived, so there is nothing to store. */
function hostId(internalKey: string) {
  const hex = createHmac("sha256", internalKey).update("codenaya/chatgpt-host/v1").digest("hex");
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Null when this server has no ChatGPT sign-in. */
export function chatGptConfig(): ChatGptConfig | null {
  const internalKey = setting("CODENAYA_CONVEX_INTERNAL_KEY");
  const api = apiUrl();
  const site = siteUrl();
  // Every reply is a stream that outlives a Next function, so there is no plan use without the relay.
  if (!internalKey || !api || !site || !relayUrl()) return null;
  const shared = { scopes: setting("CHATGPT_SCOPES") ?? DEFAULT_SCOPES, apiUrl: api };

  const clientId = setting("CHATGPT_CLIENT_ID");
  if (clientId) {
    if (site.protocol !== "https:" && !isLoopback(site)) return null;
    return {
      ...shared, mode: "hosted", clientId, clientSecret: setting("CHATGPT_CLIENT_SECRET"),
      redirectUri: new URL(CHATGPT_CALLBACK_PATH, site).href,
    };
  }
  if (process.env.VERCEL || !isLoopback(site)) return null;
  // OpenAI takes 127.0.0.1 here and not localhost; the callback route brings the browser back to the site's own host.
  return {
    ...shared, mode: "local", hostId: hostId(internalKey),
    redirectUri: `http://127.0.0.1:${site.port || "80"}${CHATGPT_CALLBACK_PATH}`,
  };
}
