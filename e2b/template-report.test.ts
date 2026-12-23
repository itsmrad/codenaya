import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { errorClass, reportPath, writeReport, type TemplateCheckReport } from "./template-report";

const dirs: string[] = [];
const folder = () => { const dir = mkdtempSync(join(tmpdir(), "template-report-test-")); dirs.push(dir); return dir; };
const report: TemplateCheckReport = { requestedSelector: "template:build", templateId: null,
  buildIdentityMethod: "cache-time heuristic", buildEvidence: null, scanned: null, facts: null, findings: [],
  sandboxCreated: true, deletionConfirmed: false, errors: [{ stage: "cleanup", errorClass: "TypeError" }] };
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); vi.unstubAllEnvs(); });

describe("private host reports", () => {
  it("defaults to the temporary directory and honors an explicit path", () => {
    vi.stubEnv("TEMPLATE_CHECK_REPORT", "");
    expect(dirname(reportPath())).toBe(tmpdir());
    vi.stubEnv("TEMPLATE_CHECK_REPORT", join(folder(), "explicit.json"));
    expect(reportPath()).toBe(process.env.TEMPLATE_CHECK_REPORT);
  });
  it("saves failures as full JSON and makes an existing public file mode 0600", () => {
    const dir = folder();
    const path = join(dir, "report.json");
    writeFileSync(path, "old");
    chmodSync(path, 0o644);
    writeReport(path, report);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(report);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(["report.json"]);
  });
  it("replaces a report symlink without overwriting its target", () => {
    const dir = folder();
    const target = join(dir, "unrelated.txt");
    const path = join(dir, "report.json");
    writeFileSync(target, "keep this");
    symlinkSync(target, path);
    writeReport(path, report);
    expect(readFileSync(target, "utf8")).toBe("keep this");
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(report);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
  it("reports class names and ignores private messages and mutable error names", () => {
    const secret = "npm_" + "a".repeat(36);
    const error = new TypeError(secret);
    error.name = secret;
    expect(errorClass(error)).toBe("TypeError");
    expect(errorClass(secret)).toBe("UnknownError");
  });
});
