import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** The Slack app's signing secret. Without it nothing of this feature is there. */
export const slackSigningSecret = () => process.env.SLACK_SIGNING_SECRET?.trim() || undefined;

/** Slack's own limit for an old request, so a copied one can't be used later. */
const MAX_AGE_SECONDS = 5 * 60;

/** Whether Slack signed this body, just now: https://docs.slack.dev/authentication/verifying-requests-from-slack */
export function isSignedBySlack({ secret, body, headers, now = Date.now() }: {
  secret: string;
  body: Buffer;
  headers: Headers;
  now?: number;
}) {
  const timestamp = headers.get("x-slack-request-timestamp") ?? "";
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;
  const expected = Buffer.from(`v0=${createHmac("sha256", secret).update(`v0:${timestamp}:`).update(body).digest("hex")}`);
  const given = Buffer.from(headers.get("x-slack-signature") ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** 32 letters and digits, so five random bits pick one. Without the ones that look alike. */
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A connect code of 60 random bits, like ABCD-EFGH-JKLM. */
export const newConnectCode = () =>
  [...randomBytes(12)].map((byte) => CODE_LETTERS[byte % 32]).join("").replace(/(.{4})(?=.)/g, "$1-");

/** What is stored of a code. Typed in lower case or without the dashes it is the same. */
export const connectCodeHash = (code: string) => sha256(code.toUpperCase().replace(/[^A-Z0-9]/g, ""));
