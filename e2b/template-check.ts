import { readFileSync } from "node:fs";
import { Sandbox, SandboxNotFoundError } from "e2b";

import { checkBuildEvidence } from "./template-build";
import type { TemplateDetails } from "./template-build";

type Pattern = { label: string; source: string; flags: string };
const REQUEST_TIMEOUT_MS = 15_000;
const SCAN_TIMEOUT_MS = 4 * 60_000;
const SANDBOX_LIFETIME_MS = 5 * 60_000;

const getBuilds = async (selector: string): Promise<TemplateDetails | null> => {
  try {
    const template = selector.split(":")[0];
    const response = await fetch(`https://api.e2b.app/templates/${encodeURIComponent(template)}`, {
      headers: { "X-API-Key": process.env.E2B_API_KEY || "" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (typeof data.templateID !== "string" || !Array.isArray(data.builds) || !data.builds.every((build: Record<string, unknown>) =>
      build && typeof build.buildID === "string" && typeof build.status === "string" &&
      typeof build.createdAt === "string" && (typeof build.finishedAt === "string" || build.finishedAt === null))) return null;
    return { templateID: data.templateID, builds: data.builds };
  } catch {
    return null; // Report missing build evidence below; never print an API error body.
  }
};

/** Starts exactly one sandbox. No host environment or secrets are passed to it. */
export const checkTemplate = async (selector: string, patterns: Pattern[]) => {
  const details = await getBuilds(selector);
  const sandbox = await Sandbox.create(selector, { timeoutMs: SANDBOX_LIFETIME_MS });
  try {
    const info = await sandbox.getInfo({ requestTimeoutMs: REQUEST_TIMEOUT_MS });
    console.log(`Requested template ${JSON.stringify(selector)}; running template ${JSON.stringify(info.templateId)}; E2B-reported build unavailable.`);
    // A fresh empty folder cannot conceal image files behind the scanner's exclusion.
    const { stdout: folder } = await sandbox.commands.run("mktemp -d /tmp/template-check.XXXXXX");
    const dir = folder.trim();
    if (!/^\/tmp\/template-check\.[A-Za-z0-9]+$/.test(dir)) throw new Error("Invalid scan folder");
    await sandbox.files.write(`${dir}/scan.mts`, readFileSync(new URL("./template-scan.ts", import.meta.url), "utf8"));
    // First image read, before npm or any command that could write to its cache.
    const { stdout: cacheTime } = await sandbox.commands.run(`node --experimental-strip-types ${dir}/scan.mts --cache-time`, {
      user: "root", timeoutMs: SCAN_TIMEOUT_MS,
    });
    const cache = JSON.parse(cacheTime);
    const evidence = checkBuildEvidence(selector, info.templateId, details, typeof cache.ctimeMs === "number" ? cache.ctimeMs : null);
    console.log(`Build evidence by cache time (heuristic, not an E2B-reported id): ${JSON.stringify(evidence)}`);
    if (!evidence.passed) console.log("build NOT checked: cache-time evidence is missing, mismatched or ambiguous.");
    await sandbox.files.write(`${dir}/config.json`, JSON.stringify(patterns));
    await sandbox.commands.run(`env -0 > ${dir}/user.env`);
    const { stdout } = await sandbox.commands.run(`node --experimental-strip-types ${dir}/scan.mts --scan ${dir}`, {
      user: "root", timeoutMs: SCAN_TIMEOUT_MS,
    });
    const { scanned, findings }: { scanned: number; findings: string[] } = JSON.parse(stdout);
    if (!Number.isInteger(scanned) || scanned <= 0 || !Array.isArray(findings) || !findings.every((finding) => typeof finding === "string")) {
      throw new Error("Incomplete scan report");
    }
    for (const finding of findings) console.log(finding);
    console.log(`${findings.length} finding(s), ${scanned} files scanned.`);
    return evidence.passed && findings.length === 0;
  } finally {
    let killFailed = false;
    try {
      await sandbox.kill({ requestTimeoutMs: REQUEST_TIMEOUT_MS });
    } catch {
      killFailed = true;
    }
    let gone = false;
    try {
      await Sandbox.getInfo(sandbox.sandboxId, { requestTimeoutMs: REQUEST_TIMEOUT_MS });
    } catch (error) {
      gone = error instanceof SandboxNotFoundError;
    }
    console.log(gone ? "Sandbox deletion confirmed (API not found)." : "Sandbox deletion NOT confirmed.");
    if (!gone || killFailed) throw new Error("Sandbox cleanup failed or could not be confirmed");
  }
};
