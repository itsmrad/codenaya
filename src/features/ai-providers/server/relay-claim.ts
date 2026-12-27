import type { PlatformProviderId } from "../platform";
import type { CHATGPT_PROVIDER } from "../registry";
import type { StreamFormat } from "./stream-assembler";

/**
 * What the run (Node) and the model relay (`convex/modelRelay.ts`) agree on. The run signs
 * a claim for one model call; the relay takes its destination and reply from the claim, never
 * from the rest of the request. Web APIs only: both runtimes load it.
 */

export const MODEL_RELAY_PATH = "/model-relay";
export const RELAY_CLAIM_HEADER = "x-codenaya-relay-claim";

/**
 * Every refusal made before the provider was called: nothing was paid, so the run can make the
 * call itself. A status no listed provider documents, because Inngest passes on the status alone.
 */
export const RELAY_REFUSED_STATUS = 412;

/**
 * Starts the error message of a reply that failed for good after the relay had answered 200.
 * Inngest stores such a reply as a success, so the run must turn it into a non-retriable error.
 */
export const RELAY_FAILED = "codenaya-relay-failed";

/**
 * How long a claim lasts: enough for Inngest to make the request. Within it, a claim works more
 * than once and signs nothing of the body: whoever holds it and a provider key can repeat the call.
 */
export const RELAY_CLAIM_TTL_MS = 5 * 60_000;

/** Room for a long chat's history; Inngest takes no larger step either. */
export const MAX_REQUEST_BYTES = 4 * 1024 * 1024;

/** The one format the relay speaks to a provider, `buildAgentKitModel`'s for it. */
export const relayFormat = (provider: PlatformProviderId): TurnClaim["format"] =>
  provider === "anthropic" ? "anthropic" : "openai-chat";

export interface TurnClaim {
  messageId: string;
  /** The model turn, as `upsertMessageSteps` numbers it in `endedTurn`. */
  turn: number;
  attempt: number;
  provider: PlatformProviderId;
  format: Exclude<StreamFormat, "openai-responses">;
}

/**
 * One call on a user's ChatGPT plan (ADR 0025), of any part of a run. It shows no live text, and
 * nothing else can make the call: OpenAI answers these only as a stream.
 */
export interface PlanClaim {
  messageId: string;
  provider: typeof CHATGPT_PROVIDER;
  /** OpenAI's API, as the Next server's settings name it. */
  apiUrl: string;
  /** From `sealForRelay`: Inngest keeps the claim in its history, so the token is never in it as it is. */
  token: string;
  /** Inngest makes no further try, so a failure must reach the run as an answer. */
  lastTry: boolean;
}

export type RelayClaim = TurnClaim | PlanClaim;

const KEY_PURPOSE = "codenaya/model-relay/v1";
const HMAC = { name: "HMAC", hash: "SHA-256" };
const encoder = new TextEncoder();

const importKey = (bytes: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey("raw", bytes, HMAC, false, ["sign", "verify"]);

/** A key of its own, so a claim and any other use of the internal key can't stand in for each other. */
const claimKey = async (internalKey: string) =>
  importKey(new Uint8Array(await crypto.subtle.sign("HMAC", await importKey(encoder.encode(internalKey)), encoder.encode(KEY_PURPOSE))));

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));

export async function signRelayClaim(claim: RelayClaim, internalKey: string, now = Date.now()) {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ ...claim, expiresAt: now + RELAY_CLAIM_TTL_MS })));
  const signature = await crypto.subtle.sign("HMAC", await claimKey(internalKey), encoder.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

/** The claim in `token`, or null when it is missing, malformed, expired or not signed with our key. */
export async function readRelayClaim(token: string | null, internalKey: string, now = Date.now()): Promise<RelayClaim | null> {
  const [payload, signature, ...rest] = token?.split(".") ?? [];
  if (!payload || !signature || rest.length) return null;
  try {
    // Web Crypto compares signatures in constant time.
    const signed = await crypto.subtle.verify("HMAC", await claimKey(internalKey), fromBase64Url(signature), encoder.encode(payload));
    if (!signed) return null;
    const { expiresAt, ...claim } = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as RelayClaim & { expiresAt: number };
    return expiresAt > now ? claim : null;
  } catch {
    // Not base64url: nothing we signed.
    return null;
  }
}

// ─── The user's token ───

const TOKEN_PURPOSE = "codenaya/model-relay/token/v1";
const IV_BYTES = 12;

const tokenKey = async (internalKey: string, use: KeyUsage) =>
  crypto.subtle.importKey(
    "raw", await crypto.subtle.sign("HMAC", await importKey(encoder.encode(internalKey)), encoder.encode(TOKEN_PURPOSE)), "AES-GCM", false, [use]);

/** Encrypts an access token for the relay, bound to the message whose run makes the call. */
export async function sealForRelay(token: string, messageId: string, internalKey: string) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(messageId) }, await tokenKey(internalKey, "encrypt"), encoder.encode(token));
  return toBase64Url(new Uint8Array([...iv, ...new Uint8Array(sealed)]));
}

/** The token in a claim, or null when it wasn't sealed by us for its message. */
export async function openForRelay({ token, messageId }: PlanClaim, internalKey: string): Promise<string | null> {
  try {
    const bytes = fromBase64Url(token);
    return new TextDecoder().decode(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData: encoder.encode(messageId) },
      await tokenKey(internalKey, "decrypt"), bytes.slice(IV_BYTES)));
  } catch {
    return null;
  }
}
