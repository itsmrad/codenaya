import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Sandbox, SandboxNotFoundError } from "e2b";
import { checkTemplate } from "./template-check";
import type { TemplateCheckReport } from "./template-report";

vi.mock("e2b", () => ({
  Sandbox: { create: vi.fn(), getInfo: vi.fn() },
  SandboxNotFoundError: class extends Error {},
}));
const build = { buildID: "build-id", status: "ready", createdAt: "2026-12-23T20:00:00Z", finishedAt: "2026-12-23T20:01:00Z" };
const facts = { node: "v22.21.0", npm: "10.9.4", osVersionId: "13", debianVersion: "13.2" };
const scanResult = { scanned: 10, findings: [], facts };
const privateValue = "npm_" + "a".repeat(36);
const fake = () => ({
  sandboxId: "sandbox-id",
  getInfo: vi.fn().mockResolvedValue({ templateId: "template-id" }),
  files: { write: vi.fn() },
  commands: { run: vi.fn(async (command: string) => ({ stdout: command.startsWith("mktemp") ? "/tmp/template-check.ABC123\n" :
    command.includes("--cache-time") ? JSON.stringify({ ctimeMs: Date.parse("2026-12-23T20:00:30Z") }) :
    command.includes("--scan") ? JSON.stringify(scanResult) : "" })) },
  kill: vi.fn(),
});
let sandbox: ReturnType<typeof fake>;
let dir: string;
let path: string;
beforeEach(() => {
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), "template-report-test-"));
  path = join(dir, "report.json");
  vi.stubEnv("TEMPLATE_CHECK_REPORT", path);
  vi.stubEnv("E2B_API_KEY", "fake-test-key");
  sandbox = fake();
  vi.mocked(Sandbox.create).mockResolvedValue(sandbox as unknown as Sandbox);
  vi.mocked(Sandbox.getInfo).mockRejectedValue(new SandboxNotFoundError("gone"));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ templateID: "template-id", builds: [build] }) }));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const run = () => checkTemplate("template-id:build-id", []);
const report = (): TemplateCheckReport => JSON.parse(readFileSync(path, "utf8"));
const output = () => JSON.stringify([vi.mocked(console.log).mock.calls, vi.mocked(console.error).mock.calls]);
const setScan = (stdout: string) => {
  const normal = sandbox.commands.run.getMockImplementation()!;
  sandbox.commands.run.mockImplementation(async (command) => command.includes("--scan") ? { stdout } : normal(command));
};

describe("template check lifecycle (no real SDK or network)", () => {
  it("passes the exact selector, sends no environment, and confirms deletion before saving a private report", async () => {
    expect(await run()).toBe(true);
    expect(Sandbox.create).toHaveBeenCalledWith("template-id:build-id", { timeoutMs: 300_000 });
    expect(sandbox.kill).toHaveBeenCalledOnce();
    expect(Sandbox.getInfo).toHaveBeenCalledWith("sandbox-id", { requestTimeoutMs: 15_000 });
    expect(sandbox.kill.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(Sandbox.getInfo).mock.invocationCallOrder[0]);
    expect(sandbox.commands.run.mock.calls[1][0]).toContain("--cache-time");
    expect(sandbox.files.write.mock.calls.some(([file]) => file.endsWith("template-metadata.mts"))).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(report()).toMatchObject({ requestedSelector: "template-id:build-id", templateId: "template-id", facts,
      buildEvidence: { passed: true }, deletionConfirmed: true, errors: [] });
  });
  it.each(["leftover", "unexplained", "unreadable", "token:github"])("saves and fails on a %s finding, printing only counts", async (kind) => {
    const finding = { kind, path: "/usr/share/private", sha256: "0".repeat(64) };
    setScan(JSON.stringify({ ...scanResult, findings: [finding] }));
    expect(await run()).toBe(false);
    expect(report().findings).toEqual([finding]);
    expect(output()).toContain(kind);
    expect(output()).not.toContain(finding.path);
  });
  it("still scans, saves and kills when build evidence is unavailable", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError(privateValue));
    expect(await run()).toBe(false);
    expect(sandbox.commands.run.mock.calls.some(([command]) => command.includes("--scan"))).toBe(true);
    expect(report()).toMatchObject({ scanned: 10, deletionConfirmed: true, errors: [{ stage: "info", errorClass: "TypeError" }] });
    expect(JSON.stringify(report()) + output()).not.toContain(privateValue);
  });
  it("saves a report when create fails", async () => {
    vi.mocked(Sandbox.create).mockRejectedValue(new TypeError(privateValue));
    expect(await run()).toBe(false);
    expect(report()).toMatchObject({ sandboxCreated: false, deletionConfirmed: false, errors: [{ stage: "create", errorClass: "TypeError" }] });
    expect(sandbox.kill).not.toHaveBeenCalled();
    expect(JSON.stringify(report()) + output()).not.toContain(privateValue);
  });
  it.each(["upload", "info", "scan", "parse"])("saves the %s error class without its message, then kills", async (stage) => {
    if (stage === "upload") sandbox.files.write.mockRejectedValue(new TypeError(privateValue));
    if (stage === "info") sandbox.getInfo.mockRejectedValue(new TypeError(privateValue));
    if (stage === "parse") setScan(privateValue);
    if (stage === "scan") {
      const normal = sandbox.commands.run.getMockImplementation()!;
      sandbox.commands.run.mockImplementation(async (command) => {
        if (command.includes("--scan")) throw new TypeError(privateValue);
        return normal(command);
      });
    }
    expect(await run()).toBe(false);
    expect(report().errors).toEqual([{ stage, errorClass: stage === "parse" ? "SyntaxError" : "TypeError" }]);
    expect(sandbox.kill).toHaveBeenCalledOnce();
    expect(JSON.stringify(report()) + output()).not.toContain(privateValue);
  });
  it("still scans when the cache-time command fails", async () => {
    const normal = sandbox.commands.run.getMockImplementation()!;
    sandbox.commands.run.mockImplementation(async (command) => {
      if (command.includes("--cache-time")) throw new TypeError(privateValue);
      return normal(command);
    });
    expect(await run()).toBe(false);
    expect(report()).toMatchObject({ scanned: 10, buildEvidence: { passed: false }, errors: [{ stage: "cache time", errorClass: "TypeError" }] });
  });
  it("records a remote cache read error class and continues the scan", async () => {
    const normal = sandbox.commands.run.getMockImplementation()!;
    sandbox.commands.run.mockImplementation(async (command) => command.includes("--cache-time") ?
      { stdout: JSON.stringify({ ctimeMs: null, errorClass: "Error" }) } : normal(command));
    expect(await run()).toBe(false);
    expect(report()).toMatchObject({ scanned: 10, errors: [{ stage: "cache time", errorClass: "Error" }] });
  });
  it("saves findings even if the sandbox remains present after killing", async () => {
    vi.mocked(Sandbox.getInfo).mockResolvedValue({} as never);
    setScan(JSON.stringify({ ...scanResult, findings: [{ kind: "unexplained", path: "/usr/private", sha256: null }] }));
    expect(await run()).toBe(false);
    expect(report()).toMatchObject({ deletionConfirmed: false, findings: [{ path: "/usr/private" }], errors: [{ stage: "cleanup" }] });
  });
  it("does not treat a network error as proof of deletion", async () => {
    vi.mocked(Sandbox.getInfo).mockRejectedValue(new TypeError(privateValue));
    expect(await run()).toBe(false);
    expect(report()).toMatchObject({ deletionConfirmed: false, errors: [{ stage: "cleanup", errorClass: "TypeError" }] });
    expect(JSON.stringify(report()) + output()).not.toContain(privateValue);
  });
  it("checks deletion and saves even when kill fails", async () => {
    sandbox.kill.mockRejectedValue(new TypeError(privateValue));
    expect(await run()).toBe(false);
    expect(Sandbox.getInfo).toHaveBeenCalled();
    expect(report()).toMatchObject({ deletionConfirmed: true, errors: [{ stage: "cleanup", errorClass: "TypeError" }] });
  });
  it("replaces an existing public report with mode 0600", async () => {
    writeFileSync(path, "old");
    chmodSync(path, 0o644);
    expect(await run()).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});
