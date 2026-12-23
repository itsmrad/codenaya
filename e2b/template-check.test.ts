import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Sandbox, SandboxNotFoundError } from "e2b";
import { checkTemplate } from "./template-check";

vi.mock("e2b", () => ({
  Sandbox: { create: vi.fn(), getInfo: vi.fn() },
  SandboxNotFoundError: class extends Error {},
}));
const build = { buildID: "build-id", status: "ready", createdAt: "2026-12-23T20:00:00Z", finishedAt: "2026-12-23T20:01:00Z" };
const fake = () => ({
  sandboxId: "sandbox-id",
  getInfo: vi.fn().mockResolvedValue({ templateId: "template-id" }),
  files: { write: vi.fn() },
  commands: { run: vi.fn(async (command: string) => ({ stdout: command.startsWith("mktemp") ? "/tmp/template-check.ABC123\n" :
    command.includes("--cache-time") ? JSON.stringify({ ctimeMs: Date.parse("2026-12-23T20:00:30Z") }) :
    command.includes("--scan") ? JSON.stringify({ scanned: 10, findings: [] }) : "" })) },
  kill: vi.fn(),
});
let sandbox: ReturnType<typeof fake>;
beforeEach(() => {
  vi.stubEnv("E2B_API_KEY", "fake-test-key");
  vi.clearAllMocks();
  sandbox = fake();
  vi.mocked(Sandbox.create).mockResolvedValue(sandbox as unknown as Sandbox);
  vi.mocked(Sandbox.getInfo).mockRejectedValue(new SandboxNotFoundError("gone"));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ templateID: "template-id", builds: [build] }) }));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const run = () => checkTemplate("template-id:build-id", []);

describe("template check lifecycle (no real SDK or network)", () => {
  it("passes the exact selector, sends no environment, uses a short lifetime, and confirms deletion", async () => {
    expect(await run()).toBe(true);
    expect(Sandbox.create).toHaveBeenCalledWith("template-id:build-id", { timeoutMs: 300_000 });
    expect(sandbox.kill).toHaveBeenCalledOnce();
    expect(Sandbox.getInfo).toHaveBeenCalledWith("sandbox-id", { requestTimeoutMs: 15_000 });
    expect(sandbox.kill.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(Sandbox.getInfo).mock.invocationCallOrder[0]);
    expect(sandbox.commands.run.mock.calls[1][0]).toContain("--cache-time");
  });
  it.each(["leftover", "unexplained", "unreadable", "token:github"])("fails the check on a %s finding, without logging values", async (kind) => {
    const normal = sandbox.commands.run.getMockImplementation()!;
    sandbox.commands.run.mockImplementation(async (command) => command.includes("--scan") ?
      { stdout: JSON.stringify({ scanned: 10, findings: [`${kind}\t/usr/share/private`] }) } : normal(command));
    expect(await run()).toBe(false);
    expect(console.log).toHaveBeenCalledWith(`${kind}\t/usr/share/private`);
  });
  it("still scans and kills when build evidence is unavailable", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("API unavailable"));
    expect(await run()).toBe(false);
    expect(sandbox.commands.run.mock.calls.some(([command]) => command.includes("--scan"))).toBe(true);
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });
  it("kills on scan failures", async () => {
    sandbox.files.write.mockRejectedValue(new Error("upload failed"));
    await expect(run()).rejects.toThrow("upload failed");
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });
  it("kills when initial sandbox info fails", async () => {
    sandbox.getInfo.mockRejectedValue(new Error("info failed"));
    await expect(run()).rejects.toThrow("info failed");
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });
  it("fails if the sandbox is still present after killing", async () => {
    vi.mocked(Sandbox.getInfo).mockResolvedValue({} as never);
    await expect(run()).rejects.toThrow("cleanup failed");
  });
  it("does not treat a network error as proof of deletion", async () => {
    vi.mocked(Sandbox.getInfo).mockRejectedValue(new Error("network down"));
    await expect(run()).rejects.toThrow("cleanup failed");
  });
  it("checks deletion even when kill fails", async () => {
    sandbox.kill.mockRejectedValue(new Error("kill failed"));
    await expect(run()).rejects.toThrow("cleanup failed");
    expect(Sandbox.getInfo).toHaveBeenCalled();
  });
});
