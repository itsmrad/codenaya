/**
 * High-confidence detection for credentials pasted into chat.
 *
 * This module is isomorphic so the browser can provide immediate feedback while
 * the API remains the authoritative boundary. It reports rule names only; callers
 * must never log or return the matched text.
 */

import { SECRET_NAME } from "../../lib/secret-name";

import { classifyEnvKey } from "./env-keys";

export const CREDENTIAL_TOKEN_PATTERNS: ReadonlyArray<{
  label: string;
  pattern: RegExp;
}> = [
  { label: "github", pattern: /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g },
  { label: "github-pat", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { label: "stripe", pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { label: "supabase-pat", pattern: /\bsbp_[A-Za-z0-9]{20,}\b/g },
  { label: "supabase-secret", pattern: /\bsb_secret_[A-Za-z0-9_-]{16,}\b/g },
  { label: "openai", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { label: "resend", pattern: /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{20,}\b/g },
  { label: "posthog-personal", pattern: /\bphx_[A-Za-z0-9]{20,}\b/g },
  { label: "sentry-token", pattern: /\bsntry[su]_[A-Za-z0-9_=+/-]{20,}/g },
  { label: "slack", pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g },
  { label: "google", pattern: /\bAIza[A-Za-z0-9_-]{30,}\b/g },
  { label: "aws", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  {
    label: "jwt",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    label: "bearer",
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,
  },
];

// Bounded runs: unbounded ones backtrack quadratically over a long base64 or
// minified line. Real schemes and users are far shorter; generated passwords
// (tokens, long random strings) can run to a few hundred characters.
export const DSN_PASSWORD_PATTERN =
  /\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]{1,256}):([^\s@/]{1,1024})@/gi;

/**
 * A generic token is only considered a credential when it follows an explicit
 * secret label. This catches custom MCP keys without flagging every long hash or
 * identifier in a coding prompt.
 */
export const LABELED_SECRET_PATTERN =
  /\b(?:api[ _-]?key|access[ _-]?token|secret(?:[ _-]?key)?|auth(?:orization)?[ _-]?token)\b\s*(?:=|:)\s*["']?(?!process\.env\b|import\.meta\.env\b|\$\{|\[?redacted\b|your[ _-]|example\b|placeholder\b|<)[A-Za-z0-9_./+=~-]{16,}/gi;

const MCP_INTENT_PATTERN = /\b(?:mcp|model context protocol)\b/i;
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const OPAQUE_TOKEN_PATTERN = /[A-Za-z0-9_+=./~-]{24,}/g;

export interface CredentialDetection {
  detected: boolean;
  /** Safe for telemetry and tests; never contains credential material. */
  matchedRules: string[];
}

/** The refusal of a project's first prompt, the same in the browser and on the server. */
export const FIRST_PROMPT_KEY_REFUSAL =
  "This prompt holds a key. Take it out, create the project, then add the key under Environment variables or connect the service under Integrations.";

export function detectCredential(text: string): CredentialDetection {
  const matchedRules = new Set<string>();

  for (const { label, pattern } of CREDENTIAL_TOKEN_PATTERNS) {
    const scoped = new RegExp(pattern.source, pattern.flags);
    if (scoped.test(text)) matchedRules.add(label);
  }

  const dsn = new RegExp(DSN_PASSWORD_PATTERN.source, DSN_PASSWORD_PATTERN.flags);
  if (dsn.test(text)) matchedRules.add("dsn-password");

  const labeled = new RegExp(
    LABELED_SECRET_PATTERN.source,
    LABELED_SECRET_PATTERN.flags,
  );
  if (labeled.test(text)) matchedRules.add("labeled-secret");

  // Custom MCP servers may use opaque keys with no provider prefix. When the
  // message explicitly concerns MCP setup, treat a long mixed letter/number
  // token as sensitive. URLs are removed first so an endpoint alone is allowed.
  if (MCP_INTENT_PATTERN.test(text)) {
    const withoutUrls = text.replace(URL_PATTERN, "");
    const opaqueCandidates = withoutUrls.match(OPAQUE_TOKEN_PATTERN) ?? [];
    if (
      opaqueCandidates.some(
        (candidate) => /[A-Za-z]/.test(candidate) && /\d/.test(candidate),
      )
    ) {
      matchedRules.add("mcp-opaque-token");
    }
  }

  return {
    detected: matchedRules.size > 0,
    matchedRules: [...matchedRules].sort(),
  };
}

/**
 * Token formats that are public by design and may sit under a public prefix:
 * Google (Firebase) web keys, and JWTs such as Supabase anon keys. A Supabase
 * service-role JWT is caught separately, by its claim.
 */
const PUBLIC_BY_DESIGN_RULES = new Set(["google", "jwt", "bearer"]);

const JWT_PAYLOAD = /^eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/;

/** A JWT's decoded claims, or `undefined` when the value is not a parseable JWT. */
export function jwtClaims(value: string): Record<string, unknown> | undefined {
  const payload = JWT_PAYLOAD.exec(value)?.[1];
  if (!payload) return undefined;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return claims && typeof claims === "object" ? (claims as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function isServiceRoleJwt(value: string): boolean {
  return jwtClaims(value)?.role === "service_role";
}

/**
 * The rule a value breaks if stored under a public (bundled) env var name, or
 * `undefined` when it is fine to publish. Only known secret formats count, so
 * URLs, publishable keys and DSNs without a password pass.
 */
export function publicValueSecretRule(value: string): string | undefined {
  const trimmed = value.trim();
  if (isServiceRoleJwt(trimmed)) return "supabase-service-role";
  const dsn = new RegExp(DSN_PASSWORD_PATTERN.source, DSN_PASSWORD_PATTERN.flags);
  if (dsn.test(trimmed)) return "dsn-password";
  return CREDENTIAL_TOKEN_PATTERNS.find(({ label, pattern }) =>
    !PUBLIC_BY_DESIGN_RULES.has(label) && new RegExp(pattern.source, pattern.flags).test(trimmed),
  )?.label;
}

/** Warns about secret-looking names that the bundler will expose publicly. */
export function publicNameLooksSecret(name: string): boolean {
  return classifyEnvKey(name) === "public" && SECRET_NAME.test(name);
}
