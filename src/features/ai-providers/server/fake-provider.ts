/**
 * THROWAWAY BRANCH, never merge. A fake model provider on the Convex site (`convex/fakeProvider.ts`)
 * for the live tests of the model relay. A call goes there only when its provider key is this value.
 * Web APIs only: Node and Convex both load it.
 */
export const FAKE_PROVIDER_KEY = "codenaya-fake-provider-key";
export const FAKE_PROVIDER_PATH = "/fake-provider";
export const FAKE_TOKEN_HEADER = "x-codenaya-fake-token";
/** What the token signs with the internal key, so that key itself never leaves for a header. */
export const FAKE_TOKEN_PURPOSE = "codenaya/fake-provider/v1";

export const isFakeKey = (header: string | null | undefined) =>
  header === FAKE_PROVIDER_KEY || header === `Bearer ${FAKE_PROVIDER_KEY}`;

/** The token both callers send: the relay and, for a direct call, the run. */
export async function fakeToken(internalKey: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(internalKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(FAKE_TOKEN_PURPOSE));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
