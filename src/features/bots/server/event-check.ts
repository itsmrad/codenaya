import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { openProviderKey, sealProviderKey } from "@/features/ai-providers/server/sealed-key";

import type { Doc } from "../../../../convex/_generated/dataModel";

/** How a sender proves itself at a bot's web address (ADR 0017). */
export type HookCheck = Doc<"botHooks">["check"];

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

const same = (given: string, expected: string) => {
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * A new secret and what is stored of it. A bearer secret is only compared, so a
 * hash is enough. A signature can't be checked with a hash, so that one is
 * sealed like a provider key.
 */
export async function newHookSecret(kind: HookCheck["kind"]): Promise<{ secret: string; check: HookCheck }> {
  const secret = `cnb_${randomBytes(32).toString("base64url")}`;
  if (kind === "bearer") return { secret, check: { kind, secretHash: sha256(secret) } };
  const { fingerprint: _fingerprint, ...sealed } = await sealProviderKey(secret, "botHooks");
  return { secret, check: { kind, ...sealed } };
}

/** Whether the request carries the secret, or a signature of its body made with it. */
export async function isFromSender(check: HookCheck, headers: Headers, body: Uint8Array): Promise<boolean> {
  if (check.kind === "bearer") {
    const [, given] = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization") ?? "") ?? [];
    return given !== undefined && same(sha256(given), check.secretHash);
  }
  const [, given] = /^sha256=([0-9a-f]{64})$/i.exec(headers.get("x-hub-signature-256") ?? "") ?? [];
  if (given === undefined) return false;
  const secret = await openProviderKey(check, "botHooks");
  return same(given.toLowerCase(), createHmac("sha256", secret).update(body).digest("hex"));
}

/** The sender's own id for the event, in the headers common services use. */
export const eventIdOf = (headers: Headers) =>
  ["x-github-delivery", "webhook-id", "idempotency-key", "x-event-id"]
    .map((name) => headers.get(name)?.trim())
    .find(Boolean);
