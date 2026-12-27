import { describe, expect, it } from "vitest";

import { type PlanClaim, RELAY_CLAIM_TTL_MS, type RelayClaim, openForRelay, readRelayClaim, sealForRelay, signRelayClaim } from "./relay-claim";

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

  it("carries a user's token that only the relay can read, and only for its own message", async () => {
    const plan: PlanClaim = {
      messageId: "m1", provider: "chatgpt", apiUrl: "https://api.openai.com/v1", lastTry: false, token: await sealForRelay("user-token", "m1", KEY),
    };
    const signed = await signRelayClaim(plan, KEY, NOW);
    expect(atob(signed.split(".")[0].replaceAll("-", "+").replaceAll("_", "/"))).not.toContain("user-token");
    expect(await openForRelay(plan, KEY)).toBe("user-token");
    expect(await openForRelay({ ...plan, messageId: "m2" }, KEY)).toBeNull();
    expect(await openForRelay(plan, "other-key")).toBeNull();
    expect(await openForRelay({ ...plan, token: "user-token" }, KEY)).toBeNull();
  });

  it("isn't signed with the internal key itself", async () => {
    const [payload, signature] = (await signRelayClaim(claim, KEY, NOW)).split(".");
    const { createHmac } = await import("node:crypto");
    expect(createHmac("sha256", KEY).update(payload).digest("base64url")).not.toBe(signature);
  });
});
