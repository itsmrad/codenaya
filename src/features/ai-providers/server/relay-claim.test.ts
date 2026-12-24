import { describe, expect, it } from "vitest";

import { RELAY_CLAIM_TTL_MS, type RelayClaim, readRelayClaim, signRelayClaim } from "./relay-claim";

const KEY = "internal-key";
const NOW = 1_700_000_000_000;
const claim: RelayClaim = { messageId: "m1", turn: 3, attempt: 1, provider: "openrouter", format: "openai-chat" };

describe("relay claims", () => {
  it("reads back what was signed, until it expires", async () => {
    const token = await signRelayClaim(claim, KEY, NOW);
    expect(await readRelayClaim(token, KEY, NOW + RELAY_CLAIM_TTL_MS - 1)).toEqual(claim);
    expect(await readRelayClaim(token, KEY, NOW + RELAY_CLAIM_TTL_MS)).toBeNull();
  });

  it("refuses another key, a changed payload or signature, and anything that isn't a claim", async () => {
    const token = await signRelayClaim(claim, KEY, NOW);
    const [payload, signature] = token.split(".");
    const forged = btoa(JSON.stringify({ ...claim, provider: "openai", expiresAt: NOW * 2 })).replaceAll("=", "");
    expect(await readRelayClaim(token, "other-key", NOW)).toBeNull();
    for (const bad of [
      null, "", ".", payload, `${payload}.`, `.${signature}`, `${token}.x`, `${forged}.${signature}`,
      `${payload}.${signature.slice(0, -4)}AAAA`, `${payload}.${signature.slice(0, 10)}`, `${payload}.not base64!`, KEY,
    ]) {
      expect(await readRelayClaim(bad, KEY, NOW), String(bad)).toBeNull();
    }
  });

  it("isn't signed with the internal key itself", async () => {
    const [payload, signature] = (await signRelayClaim(claim, KEY, NOW)).split(".");
    const { createHmac } = await import("node:crypto");
    expect(createHmac("sha256", KEY).update(payload).digest("base64url")).not.toBe(signature);
  });
});
