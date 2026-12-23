/**
 * Paid live check; never builds, publishes or changes template visibility.
 * Usage: E2B_TEMPLATE='template:build_id' npm run e2b:template:check
 * Needs E2B_API_KEY on the host only. A tag can be requested, but cannot pass
 * build confirmation: use a build ID. Default template: codenaya-node22.
 * Prints paths/kinds, build-time evidence and deletion confirmation; no values.
 */
// Registers plain Node's resolver for the app's extensionless imports.
await import(new URL("./starters.mts", import.meta.url).href);
const { CREDENTIAL_TOKEN_PATTERNS, DSN_PASSWORD_PATTERN }: typeof import("../src/features/integrations/credential-guard") =
  await import(new URL("../src/features/integrations/credential-guard.ts", import.meta.url).href);
const { checkTemplate }: typeof import("./template-check") = await import(new URL("./template-check.ts", import.meta.url).href);

const patterns = [...CREDENTIAL_TOKEN_PATTERNS, { label: "dsn-password", pattern: DSN_PASSWORD_PATTERN }].map(
  ({ label, pattern }) => ({ label, source: pattern.source, flags: pattern.flags }),
);
try {
  if (!await checkTemplate(process.env.E2B_TEMPLATE?.trim() || "codenaya-node22", patterns)) process.exitCode = 1;
} catch {
  // SDK command errors can contain stdout/stderr, including private file contents.
  console.error("[template-check] Check failed: build NOT checked or scan/cleanup incomplete.");
  process.exitCode = 1;
}
