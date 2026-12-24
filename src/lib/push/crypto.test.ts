import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";

import { encryptPayload, vapidAuthorization } from "./crypto";

/** RFC 8291, appendix A. */
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  senderPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  devicePrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  devicePublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const device = { p256dh: RFC.devicePublic, auth: RFC.auth };

/** What the browser does, written from the RFC and not from the code under test. */
function decrypt(body: Uint8Array) {
  const data = Buffer.from(body);
  const salt = data.subarray(0, 16);
  const senderKey = data.subarray(21, 21 + data[20]);
  const sealed = data.subarray(21 + data[20]);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(RFC.devicePrivate, "base64url"));
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), senderKey]);
  const ikm = Buffer.from(hkdfSync("sha256", ecdh.computeSecret(senderKey), Buffer.from(RFC.auth, "base64url"), info, 32));
  const key = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12));
  const decipher = createDecipheriv("aes-128-gcm", key, nonce);
  decipher.setAuthTag(sealed.subarray(-16));
  const padded = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  expect(padded.at(-1)).toBe(2);
  return padded.subarray(0, -1).toString();
}

describe("encryptPayload", () => {
  it("gives the RFC's bytes for the RFC's keys", () => {
    const body = encryptPayload(RFC.plaintext, device, { salt: RFC.salt, privateKey: RFC.senderPrivate });
    expect(Buffer.from(body).toString("base64url")).toBe(RFC.body);
  });

  it("can be read by the device, and never repeats its salt or key", () => {
    const [first, second] = [encryptPayload("Grüße", device), encryptPayload("Grüße", device)];
    expect(decrypt(first)).toBe("Grüße");
    expect(decrypt(second)).toBe("Grüße");
    expect(Buffer.from(first.subarray(0, 86))).not.toEqual(Buffer.from(second.subarray(0, 86)));
  });
});

describe("vapidAuthorization", () => {
  const now = Date.UTC(2026, 0, 1);
  const header = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", {
    keys: { publicKey: RFC.senderPublic, privateKey: RFC.senderPrivate },
    contact: "https://example.com",
    now,
  });
  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
  const [head, claims, signature] = token.split(".");
  const parse = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());

  it("names the push service, the contact and an end within a day", () => {
    expect(key).toBe(RFC.senderPublic);
    expect(parse(head)).toEqual({ typ: "JWT", alg: "ES256" });
    expect(parse(claims)).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: now / 1000 + 12 * 60 * 60,
      sub: "https://example.com",
    });
  });

  it("is signed by the private key", () => {
    const point = Buffer.from(RFC.senderPublic, "base64url");
    const publicKey = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url"),
      },
    });
    const check = (text: string) =>
      verify("sha256", Buffer.from(text), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
    expect(check(`${head}.${claims}`)).toBe(true);
    expect(check(`${head}.${claims}x`)).toBe(false);
  });
});
