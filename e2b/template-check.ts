import { readFileSync } from "node:fs";
import { Sandbox, SandboxNotFoundError } from "e2b";

import { checkBuildEvidence, type TemplateDetails } from "./template-build";
import { errorClass, reportPath, writeReport, type TemplateCheckReport } from "./template-report";

import type { ReportFinding } from "./template-metadata";

type Pattern = { label: string; source: string; flags: string };
const REQUEST_TIMEOUT_MS = 15_000;
const SCAN_TIMEOUT_MS = 4 * 60_000;
const SANDBOX_LIFETIME_MS = 5 * 60_000;

const getBuilds = async (selector: string): Promise<TemplateDetails> => {
  const template = selector.split(":")[0];
  const response = await fetch(`https://api.e2b.app/templates/${encodeURIComponent(template)}`, {
    headers: { "X-API-Key": process.env.E2B_API_KEY || "" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (typeof data.templateID !== "string" || !Array.isArray(data.builds) || !data.builds.every((build: Record<string, unknown>) =>
    build && typeof build.buildID === "string" && typeof build.status === "string" &&
    typeof build.createdAt === "string" && (typeof build.finishedAt === "string" || build.finishedAt === null))) throw new TypeError();
  return { templateID: data.templateID, builds: data.builds };
};

const deleteSandbox = async (sandbox: Sandbox, report: TemplateCheckReport) => {
  try {
    await sandbox.kill({ requestTimeoutMs: REQUEST_TIMEOUT_MS });
  } catch (error) {
    report.errors.push({ stage: "cleanup", errorClass: errorClass(error) });
  }
  try {
    await Sandbox.getInfo(sandbox.sandboxId, { requestTimeoutMs: REQUEST_TIMEOUT_MS });
    report.errors.push({ stage: "cleanup", errorClass: "SandboxStillPresent" });
  } catch (error) {
    if (error instanceof SandboxNotFoundError) report.deletionConfirmed = true;
    else report.errors.push({ stage: "cleanup", errorClass: errorClass(error) });
  }
};

const parseScan = (stdout: string) => {
  const result: { scanned: number; findings: ReportFinding[]; facts: TemplateCheckReport["facts"] } = JSON.parse(stdout);
  if (!Number.isInteger(result.scanned) || result.scanned <= 0 || !result.facts || !Array.isArray(result.findings) ||
      !result.findings.every((finding) => finding && typeof finding.kind === "string" && typeof finding.path === "string" &&
        (finding.sha256 === null || /^[0-9a-f]{64}$/.test(finding.sha256)))) throw new TypeError();
  return result;
};

/** Starts exactly one sandbox. No host environment or secrets are passed to it. */
export const checkTemplate = async (selector: string, patterns: Pattern[]) => {
  const report: TemplateCheckReport = { requestedSelector: selector, templateId: null,
    buildIdentityMethod: "cache-time heuristic; E2B-reported build id unavailable", buildEvidence: null,
    scanned: null, facts: null, findings: [], sandboxCreated: false, deletionConfirmed: false, errors: [] };
  const path = reportPath();
  let sandbox: Sandbox | undefined;
  let stage = "info";
  let details: TemplateDetails | null = null;
  try {
    try { details = await getBuilds(selector); }
    catch (error) { report.errors.push({ stage, errorClass: errorClass(error) }); }
    stage = "create";
    sandbox = await Sandbox.create(selector, { timeoutMs: SANDBOX_LIFETIME_MS });
    report.sandboxCreated = true;
    stage = "info";
    report.templateId = (await sandbox.getInfo({ requestTimeoutMs: REQUEST_TIMEOUT_MS })).templateId;
    stage = "upload";
    // A fresh empty folder cannot conceal image files behind the scanner's exclusion.
    const { stdout: folder } = await sandbox.commands.run("mktemp -d /tmp/template-check.XXXXXX");
    const dir = folder.trim();
    if (!/^\/tmp\/template-check\.[A-Za-z0-9]+$/.test(dir)) throw new TypeError();
    for (const [source, destination] of [["template-scan.ts", "scan.mts"], ["template-metadata.ts", "template-metadata.mts"]]) {
      await sandbox.files.write(`${dir}/${destination}`, readFileSync(new URL(source, import.meta.url), "utf8"));
    }
    let ctimeMs: number | null = null;
    try {
      stage = "cache time";
      const { stdout } = await sandbox.commands.run(`node --experimental-strip-types ${dir}/scan.mts --cache-time`, { user: "root", timeoutMs: SCAN_TIMEOUT_MS });
      stage = "parse";
      const cache = JSON.parse(stdout);
      ctimeMs = typeof cache.ctimeMs === "number" ? cache.ctimeMs : null;
      if (cache.errorClass) report.errors.push({ stage: "cache time", errorClass:
        /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(cache.errorClass) ? cache.errorClass : "UnknownError" });
    } catch (error) { report.errors.push({ stage, errorClass: errorClass(error) }); }
    report.buildEvidence = checkBuildEvidence(selector, report.templateId, details, ctimeMs);
    stage = "upload";
    await sandbox.files.write(`${dir}/config.json`, JSON.stringify(patterns));
    await sandbox.commands.run(`env -0 > ${dir}/user.env`);
    stage = "scan";
    const { stdout } = await sandbox.commands.run(`node --experimental-strip-types ${dir}/scan.mts --scan ${dir}`, { user: "root", timeoutMs: SCAN_TIMEOUT_MS });
    stage = "parse";
    const result = parseScan(stdout);
    report.scanned = result.scanned;
    report.findings = result.findings;
    report.facts = result.facts;
  } catch (error) {
    report.errors.push({ stage, errorClass: errorClass(error) });
  } finally {
    if (sandbox) await deleteSandbox(sandbox, report);
  }
  let saved = false;
  try { writeReport(path, report); saved = true; }
  catch (error) { report.errors.push({ stage: "report", errorClass: errorClass(error) }); }
  const counts: Record<string, number> = {};
  for (const { kind } of report.findings) counts[kind] = (counts[kind] ?? 0) + 1;
  console.log(JSON.stringify({ findingCounts: counts }));
  console.log(JSON.stringify({ requestedSelector: selector, templateId: report.templateId, method: report.buildIdentityMethod,
    buildEvidence: report.buildEvidence, status: report.buildEvidence?.passed ? "cache-time evidence matched" : "build NOT checked" }));
  console.log(`Sandbox deletion ${report.deletionConfirmed ? "confirmed" : "NOT confirmed"}.`);
  for (const error of report.errors) console.error(`[template-check] stage=${error.stage} errorClass=${error.errorClass}`);
  if (saved) console.log(`Report: ${path}`);
  return saved && report.errors.length === 0 && report.buildEvidence?.passed === true && report.scanned !== null &&
    report.findings.length === 0 && report.deletionConfirmed;
};
