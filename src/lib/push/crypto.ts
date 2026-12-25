import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

/**
 * Web push encryption (RFC 8291, aes128gcm) and the sender's proof (VAPID, RFC 8292).
 * Node only: Convex's "use node" action imports it.
 */

const RECORD_SIZE = 4096;
/** Push services refuse a proof that is valid for more than 24 hours. */
const PROOF_SECONDS = 12 * 60 * 60;

const bytes = (value: string) => Buffer.from(value, "base64url");
const hkdf = (secret: Buffer, salt: Buffer, info: Buffer | string, length: number) =>
  Buffer.from(hkdfSync("sha256", secret, salt, info, length));

/** The request body only this device can read. `fixed` is for the RFC's test vector. */
export function encryptPayload(
  payload: string,
  device: { p256dh: string; auth: string },
  fixed?: { salt: string; privateKey: string },
): Uint8Array<ArrayBuffer> {
  const salt = fixed ? bytes(fixed.salt) : randomBytes(16);
  const sender = createECDH("prime256v1");
  if (fixed) sender.setPrivateKey(bytes(fixed.privateKey));
  else sender.generateKeys();
  const senderKey = sender.getPublicKey();
  const deviceKey = bytes(device.p256dh);

  const secret = hkdf(
    sender.computeSecret(deviceKey),
    bytes(device.auth),
    Buffer.concat([Buffer.from("WebPush: info\0"), deviceKey, senderKey]),
    32,
  );
  const key = hkdf(secret, salt, "Content-Encoding: aes128gcm\0", 16);
  const nonce = hkdf(secret, salt, "Content-Encoding: nonce\0", 12);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  return new Uint8Array(
    Buffer.concat([
      salt,
      recordSize,
      Buffer.from([senderKey.length]),
      senderKey,
      cipher.update(payload, "utf8"),
      // Marks the last record; ours is the only one.
      cipher.update(Buffer.from([2])),
      cipher.final(),
      cipher.getAuthTag(),
    ]),
  );
}

/** The `Authorization` header that proves to `endpoint`'s service who sends. */
export function vapidAuthorization(
  endpoint: string,
  { keys, contact, now }: { keys: { publicKey: string; privateKey: string }; contact: string; now: number },
): string {
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + PROOF_SECONDS,
    sub: contact,
  })}`;
  const point = bytes(keys.publicKey);
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"),
      d: keys.privateKey,
    },
  });
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}
