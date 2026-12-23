import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), kill: vi.fn(), getProvider: vi.fn() }));

vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("./provider/registry", () => ({ getProvider: mocks.getProvider }));

import { killOutdatedPreviews, killRevokedRuntimes } from "./runtime-fence";

describe("killRevokedRuntimes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getProvider.mockReturnValue({ kill: mocks.kill });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("records a failed kill as revoke_failed, and the next sweep's kill removes it", async () => {
    mocks.query.mockResolvedValue([{ _id: "h1", sandboxId: "e2b:sbx_1" }]);
    mocks.kill.mockRejectedValueOnce(new Error("E2B unavailable"));

    expect(await killRevokedRuntimes("internal")).toEqual({ sandboxIds: ["e2b:sbx_1"], failed: 1 });
    expect(mocks.mutation).toHaveBeenLastCalledWith(expect.anything(), { internalKey: "internal", handleId: "h1", killed: false });

    mocks.kill.mockResolvedValueOnce(true);
    expect(await killRevokedRuntimes("internal")).toEqual({ sandboxIds: ["e2b:sbx_1"], failed: 0 });
    expect(mocks.kill).toHaveBeenLastCalledWith("sbx_1");
    expect(mocks.mutation).toHaveBeenLastCalledWith(expect.anything(), { internalKey: "internal", handleId: "h1", killed: true });
  });

  it("kills at most 5 sandboxes at a time", async () => {
    mocks.query.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ _id: `h${i}`, sandboxId: `e2b:sbx_${i}` })));
    let inFlight = 0;
    let peak = 0;
    mocks.kill.mockImplementation(async () => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      return true;
    });

    expect(await killRevokedRuntimes("internal")).toEqual(expect.objectContaining({ failed: 0 }));
    expect(mocks.kill).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(5);
  });

  it("killOutdatedPreviews never throws; the sweep retries what it misses", async () => {
    mocks.query.mockRejectedValue(new Error("Convex unavailable"));

    await expect(killOutdatedPreviews("internal", "project_a" as never)).resolves.toBeUndefined();
  });

  it("counts a sandbox that is already gone as killed", async () => {
    mocks.query.mockResolvedValue([{ _id: "h1", sandboxId: "e2b:sbx_gone" }]);
    mocks.kill.mockResolvedValue(false);

    expect(await killRevokedRuntimes("internal")).toEqual({ sandboxIds: ["e2b:sbx_gone"], failed: 0 });
    expect(mocks.mutation).toHaveBeenCalledWith(expect.anything(), { internalKey: "internal", handleId: "h1", killed: true });
  });

  it.each(["other:sbx_1", "e2b:", "e2b~:sbx_1", "e2b~conn1:sbx_1", "blaxel:", "blaxel~conn1:cn-1"])("records %j, which it can't read or open, as a failed kill, however old and without our keys", async (sandboxId) => {
    const { getProvider } = await vi.importActual<typeof import("./provider/registry")>("./provider/registry");
    // Ours is faked; the real one answers for a connected account.
    mocks.getProvider.mockImplementation((id: "e2b", account?: string) => (account === undefined ? { kill: mocks.kill } : getProvider(id, account)));
    vi.stubEnv("BL_API_KEY", "");
    vi.stubEnv("BL_WORKSPACE", "");
    mocks.query.mockResolvedValue([{ _id: "h1", _creationTime: 0, sandboxId }]);

    expect(await killRevokedRuntimes("internal")).toEqual({ sandboxIds: [sandboxId], failed: 1 });
    vi.unstubAllEnvs();

    expect(mocks.kill).not.toHaveBeenCalled();
    expect(mocks.mutation).toHaveBeenCalledExactlyOnceWith(expect.anything(), { internalKey: "internal", handleId: "h1", killed: false });
  });

  describe("a Blaxel handle after its keys are removed", () => {
    const sweep = (ageMs: number) => {
      vi.stubEnv("BL_API_KEY", "");
      vi.stubEnv("BL_WORKSPACE", "");
      mocks.getProvider.mockImplementation(() => {
        throw new Error("BL_API_KEY and BL_WORKSPACE must be set");
      });
      mocks.query.mockResolvedValue([{ _id: "h1", _creationTime: Date.now() - ageMs, sandboxId: "blaxel:cn-1" }]);
      return killRevokedRuntimes("internal");
    };
    afterEach(() => vi.unstubAllEnvs());

    it("counts it as stopped once past the maximum sandbox life", async () => {
      expect(await sweep(66 * 60_000)).toMatchObject({ failed: 0 });
      expect(mocks.mutation).toHaveBeenCalledWith(expect.anything(), { internalKey: "internal", handleId: "h1", killed: true });
    });

    it("keeps blocking while the sandbox may still be alive", async () => {
      expect(await sweep(59 * 60_000)).toMatchObject({ failed: 1 });
      expect(mocks.mutation).toHaveBeenCalledWith(expect.anything(), { internalKey: "internal", handleId: "h1", killed: false });
    });
  });

  it("keeps blocking on an ordinary kill failure, however old the handle", async () => {
    vi.stubEnv("BL_API_KEY", "key");
    vi.stubEnv("BL_WORKSPACE", "workspace");
    mocks.query.mockResolvedValue([{ _id: "h1", _creationTime: 0, sandboxId: "blaxel:cn-1" }]);
    mocks.kill.mockRejectedValue(new Error("Blaxel unavailable"));

    expect(await killRevokedRuntimes("internal")).toMatchObject({ failed: 1 });
    vi.unstubAllEnvs();
  });

  it("looks a client sandbox id up by its canonical form", async () => {
    mocks.query.mockResolvedValue([]);

    await killRevokedRuntimes("internal", { sandboxId: "sbx_1" });

    expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { internalKey: "internal", projectId: undefined, sandboxId: "e2b:sbx_1" });
  });
});
