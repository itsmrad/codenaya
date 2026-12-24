import { expect, it } from "vitest";

import { detectCredential } from "./credential-guard";
import { findPastedSecret, freeEnvName, withoutSecret } from "./pasted-secret";

const body = "a1B2c3D4e5F6g7H8i9J0k1L2";
const stripe = `sk_live_${body}`;

it.each([
  [`Use ${stripe} for payments.`, "STRIPE_SECRET_KEY", "Use STRIPE_SECRET_KEY for payments."],
  [`My key is ${stripe}.`, "STRIPE_SECRET_KEY", "My key is STRIPE_SECRET_KEY."],
  [`sk-ant-${body}`, "ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY"],
  [`sk-or-v1-${body}`, "OPENROUTER_API_KEY", "OPENROUTER_API_KEY"],
  [`sk-proj-${body}`, "OPENAI_API_KEY", "OPENAI_API_KEY"],
  [`Send Authorization: Bearer ${body}`, "ACCESS_TOKEN", "Send Authorization: Bearer ACCESS_TOKEN"],
  [`api key: ${body}`, "API_KEY", "api key: API_KEY"],
  [`PAY_KEY="${stripe}" is mine`, "PAY_KEY", "PAY_KEY is mine"],
  [`Set VITE_PAY=${stripe}`, "STRIPE_SECRET_KEY", "Set VITE_PAY=STRIPE_SECRET_KEY"],
  ["Use postgres://me:pa$$word@db.example.com/shop, please", "DATABASE_URL", "Use DATABASE_URL, please"],
])("takes the key out of %j", (text, name, left) => {
  const secret = findPastedSecret(text)!;
  expect(secret.name).toBe(name);
  expect(withoutSecret(text, secret, name)).toBe(left);
  expect(detectCredential(left).detected).toBe(false);
});

it("takes the whole run, so no piece of the key stays", () => {
  const text = `Use ${stripe}/rest-of+it== now`;
  expect(findPastedSecret(text)?.value).toBe(`${stripe}/rest-of+it==`);
});

it("replaces every copy of the key", () => {
  const text = `${stripe} and again ${stripe}`;
  expect(withoutSecret(text, findPastedSecret(text)!, "A")).toBe("A and again A");
});

it("finds the next key once the first is stored", () => {
  const text = `${stripe} and re_12345678_${body}`;
  const left = withoutSecret(text, findPastedSecret(text)!, "STRIPE_SECRET_KEY");
  expect(findPastedSecret(left)?.name).toBe("RESEND_API_KEY");
});

it.each([
  ["plain text", "Make the button bigger"],
  ["an env file, whose other lines may be secret too", `PAY=${stripe}\nDB_PASSWORD=hunter2`],
  ["an AWS key id, which comes with a second key", "AKIAABCDEFGHIJKLMNOP and wJalrXUtnFEMI"],
])("offers nothing for %s", (_, text) => {
  expect(findPastedSecret(text)).toBeNull();
});

it("never takes the name of a stored variable", () => {
  expect(freeEnvName("A", new Set())).toBe("A");
  expect(freeEnvName("A", new Set(["A", "A_2"]))).toBe("A_3");
});
