/**
 * Checks the built E2B template for anything private. It has to pass before the
 * template is made public.
 *
 * Starts one sandbox from the template, scans it there (e2b/template-scan.ts),
 * prints the path and kind of each finding, never a value, and kills the
 * sandbox. Exits 1 on any finding.
 *
 * Usage (needs E2B_API_KEY; starts a paid sandbox):
 *   npm run e2b:template:check
 * Uses E2B_TEMPLATE (default: codenaya-node22).
 */
import { readFileSync } from "node:fs";

import { Sandbox } from "e2b";

// Importing starters.mts registers the resolver that lets plain Node load the
// app's extensionless imports.
await import(new URL("./starters.mts", import.meta.url).href);
const { CREDENTIAL_TOKEN_PATTERNS, DSN_PASSWORD_PATTERN }: typeof import("../src/features/integrations/credential-guard") =
  await import(new URL("../src/features/integrations/credential-guard.ts", import.meta.url).href);

const TEMPLATE_NAME = process.env.E2B_TEMPLATE?.trim() || "codenaya-node22";
const DIR = "/tmp/template-check";
const SCAN_TIMEOUT_MS = 8 * 60_000;
// The backstop if this process dies before it can kill the sandbox.
const SANDBOX_LIFETIME_MS = 10 * 60_000;

const patterns = [...CREDENTIAL_TOKEN_PATTERNS, { label: "dsn-password", pattern: DSN_PASSWORD_PATTERN }].map(
  ({ label, pattern }) => ({ label, source: pattern.source, flags: pattern.flags }),
);

const sandbox = await Sandbox.create(TEMPLATE_NAME, { timeoutMs: SANDBOX_LIFETIME_MS });
try {
  await sandbox.files.write(`${DIR}/scan.mts`, readFileSync(new URL("./template-scan.ts", import.meta.url), "utf8"));
  await sandbox.files.write(`${DIR}/config.json`, JSON.stringify(patterns));
  // The variables a preview's commands get; the scan adds every running process's.
  await sandbox.commands.run(`env -0 > ${DIR}/user.env`);
  // As root, so nothing is unreadable.
  const { stdout } = await sandbox.commands.run(`node --experimental-strip-types ${DIR}/scan.mts --scan ${DIR}`, {
    user: "root",
    timeoutMs: SCAN_TIMEOUT_MS,
  });
  const { scanned, findings }: { scanned: number; findings: string[] } = JSON.parse(stdout);
  if (!scanned) throw new Error("The scan read no files");

  for (const finding of findings) console.log(finding);
  console.log(`${findings.length} finding(s) in template "${TEMPLATE_NAME}", ${scanned} files scanned.`);
  if (findings.length) process.exitCode = 1;
} finally {
  await sandbox.kill();
}
