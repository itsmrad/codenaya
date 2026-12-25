import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), getOwnedSandbox: vi.fn(), recoverEsbuild: vi.fn(), ownedProject: vi.fn(), writeProjectBinaries: vi.fn() }));
vi.mock("@/features/projects/server/require-owned-project", () => ({ requireOwnedProject: mocks.ownedProject }));
vi.mock("@/features/sandbox-preview/server/write-binaries", () => ({ writeProjectBinaries: mocks.writeProjectBinaries }));
vi.mock("@/features/sandbox-preview/server/runtime-fence", () => ({ isRevokedRuntime: async () => false, killOwnConnected: vi.fn() }));
vi.mock("@/features/auth/server/require-user-id", () => ({ requireUserId: mocks.auth }));
vi.mock("@/features/sandbox-preview/server/sandbox-registry", () => ({ getOwnedSandbox: mocks.getOwnedSandbox, readOwnedSandbox: async () => ({}), forgetSandbox: vi.fn() }));
vi.mock("@/features/sandbox-preview/server/recover-esbuild", () => ({ recoverEsbuild: mocks.recoverEsbuild }));
import { DELETE, PATCH, POST } from "./route";
import { resetRateLimits } from "@/lib/rate-limit";

const params = { params: Promise.resolve({ sandboxId: "sbx_1" }) };
const post = (body = '{"action":"recover-esbuild"}') => POST(new Request("http://localhost/api/sandbox/sbx_1", { method: "POST", body }), params);
beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  mocks.auth.mockResolvedValue({ userId: "alice", unauthorized: null });
  mocks.getOwnedSandbox.mockResolvedValue({ sandboxId: "sbx_1" });
  mocks.recoverEsbuild.mockResolvedValue("restarted");
});

describe("POST sandbox esbuild recovery (#776)", () => {
  it("authenticates before parsing or accessing the sandbox", async () => {
    mocks.auth.mockResolvedValue({ unauthorized: Response.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await post("{")).status).toBe(401);
    expect(mocks.getOwnedSandbox).not.toHaveBeenCalled();
  });
  it.each(["{", "{}", '{"action":"run-command"}'])("rejects invalid input %s", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.getOwnedSandbox).not.toHaveBeenCalled();
  });
  it("does not restart a foreign sandbox", async () => {
    mocks.getOwnedSandbox.mockResolvedValue(null);
    expect((await post()).status).toBe(404);
    expect(mocks.getOwnedSandbox).toHaveBeenCalledWith("sbx_1", "alice");
    expect(mocks.recoverEsbuild).not.toHaveBeenCalled();
  });
  it.each(["restarted", "busy", "limited", "unavailable"])("returns the bounded recovery outcome %s", async (status) => {
    mocks.recoverEsbuild.mockResolvedValue(status);
    expect(await (await post()).json()).toEqual({ status });
  });
  it("bounds requests before another E2B call", async () => {
    for (let i = 0; i < 30; i++) await post();
    expect((await post()).status).toBe(429);
    expect(mocks.getOwnedSandbox).toHaveBeenCalledTimes(30);
  });
  it("does not expose E2B exception text", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mocks.recoverEsbuild.mockRejectedValue(new Error("private-command-env"));
      const response = await post();
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain("private-command-env");
      expect(warning).toHaveBeenCalledWith("[sandbox-recovery] Dev server recovery failed");
    } finally { warning.mockRestore(); }
  });
});

describe("malformed sandbox ids (PR3c)", () => {
  const at = (sandboxId: string) => ({ params: Promise.resolve({ sandboxId }) });
  const url = "http://localhost/api/sandbox/x";
  const files = JSON.stringify({ files: [{ path: "src/App.tsx", content: "x" }] });

  it.each(["../sbx", "other:sbx_1", "e2b:", "sbx 1"])("answers %j with the unknown-id 404 before any lookup", async (id) => {
    const responses = [
      await DELETE(new Request(url, { method: "DELETE" }), at(id)),
      await POST(new Request(url, { method: "POST", body: '{"action":"recover-esbuild"}' }), at(id)),
      await PATCH(new Request(url, { method: "PATCH", body: files }), at(id)),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Sandbox not found", code: "sandbox_gone" });
    }
    expect(mocks.getOwnedSandbox).not.toHaveBeenCalled();
    expect(mocks.recoverEsbuild).not.toHaveBeenCalled();
  });

  it("answers a well-formed id nobody owns with the same 404", async () => {
    mocks.getOwnedSandbox.mockResolvedValue(null);
    const response = await DELETE(new Request(url, { method: "DELETE" }), at("sbx_9"));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Sandbox not found", code: "sandbox_gone" });
  });
});

describe("PATCH removals", () => {
  const sandbox = { writeFiles: vi.fn(), run: vi.fn() };
  const sync = (body: object) =>
    PATCH(new Request("http://localhost/api/sandbox/sbx_1", { method: "PATCH", body: JSON.stringify(body) }), params);
  const page = { path: "app/page.tsx", content: "x" };

  beforeEach(() => {
    sandbox.writeFiles.mockResolvedValue(undefined);
    sandbox.run.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
    mocks.getOwnedSandbox.mockResolvedValue(sandbox);
  });

  it("removes before writing, with the paths kept out of the command", async () => {
    const removed = ["app/page.js", "it's $(here).ts"];
    expect((await sync({ files: [page], removed })).status).toBe(200);
    const [[list], [written]] = sandbox.writeFiles.mock.calls;
    expect(list[0].data).toBe(`${removed.join("\n")}\n`);
    const [command, options] = sandbox.run.mock.calls[0];
    expect(command).not.toContain("page.js");
    expect(options).toMatchObject({ cwd: "/home/user/app", envs: { REMOVED_LIST: list[0].path } });
    expect(written).toEqual([{ path: "/home/user/app/app/page.tsx", data: "x" }]);
    expect(sandbox.run.mock.invocationCallOrder[0]).toBeLessThan(sandbox.writeFiles.mock.invocationCallOrder[1]);
  });

  it("accepts a removal with nothing to write, and a client that sends no removals", async () => {
    expect((await sync({ files: [], removed: ["a.ts"] })).status).toBe(200);
    expect(sandbox.writeFiles).toHaveBeenCalledTimes(1);
    expect((await sync({ files: [page] })).status).toBe(200);
    expect(sandbox.run).toHaveBeenCalledTimes(1);
  });

  it.each(["", ".", "/", "/etc/passwd", "../secret", "a/../../b", "a\nb"])("refuses the removal of %j", async (path) => {
    expect((await sync({ files: [page], removed: [path] })).status).toBe(400);
    expect(mocks.getOwnedSandbox).not.toHaveBeenCalled();
  });

  it("refuses an empty sync and more removals than a project has files", async () => {
    expect((await sync({ files: [], removed: [] })).status).toBe(400);
    const removed = Array.from({ length: 5001 }, (_, i) => `${i}.ts`);
    expect((await sync({ files: [], removed })).status).toBe(400);
  });

  it("does not touch another user's sandbox", async () => {
    mocks.getOwnedSandbox.mockResolvedValue(null);
    expect((await sync({ files: [], removed: ["a.ts"] })).status).toBe(404);
    expect(sandbox.run).not.toHaveBeenCalled();
    expect(sandbox.writeFiles).not.toHaveBeenCalled();
  });

  it("reports a failed removal, so the client retries it", async () => {
    sandbox.run.mockResolvedValue({ exitCode: 1, stdout: "", stderr: "denied" });
    expect((await sync({ files: [page], removed: ["a.ts"] })).status).toBe(500);
  });
});

describe("PATCH binaries", () => {
  const sandbox = { writeFiles: vi.fn(), run: vi.fn() };
  const sync = (body: object) =>
    PATCH(new Request("http://localhost/api/sandbox/sbx_1", { method: "PATCH", body: JSON.stringify(body) }), params);

  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    mocks.getOwnedSandbox.mockResolvedValue(sandbox);
    mocks.ownedProject.mockResolvedValue({ found: { _id: "p1" } });
    mocks.writeProjectBinaries.mockResolvedValue(["logo.png"]);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reads no binary for a text edit, even from a client that names the project", async () => {
    expect((await sync({ files: [{ path: "a.ts", content: "x" }], projectId: "p1" })).status).toBe(200);
    expect(mocks.writeProjectBinaries).not.toHaveBeenCalled();
  });

  it("writes only the named ones and answers which arrived", async () => {
    const response = await sync({ files: [], binaries: ["logo.png", "gone.png"], projectId: "p1" });
    expect(await response.json()).toMatchObject({ success: true, writtenBinaries: ["logo.png"] });
    expect(mocks.writeProjectBinaries).toHaveBeenCalledWith(sandbox, "p1", "internal", ["logo.png", "gone.png"]);
  });

  it("reads nothing of a project the user doesn't own", async () => {
    mocks.ownedProject.mockResolvedValue({ notFound: Response.json({}, { status: 404 }) });
    expect(await (await sync({ files: [], binaries: ["logo.png"], projectId: "p2" })).json()).toMatchObject({ writtenBinaries: [] });
    expect(mocks.writeProjectBinaries).not.toHaveBeenCalled();
  });
});
