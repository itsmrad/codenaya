import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ revoked: vi.fn(), removed: vi.fn(), paused: vi.fn(), machines: vi.fn() }));
vi.mock("@/inngest/client", () => ({
  inngest: { createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }) },
}));
vi.mock("../server/runtime-fence", () => ({ killRevokedRuntimes: mocks.revoked }));
vi.mock("../server/connected-accounts", () => ({ sweepRemovedConnections: mocks.removed }));
vi.mock("../server/paused-previews", () => ({ sweepPausedPreviews: mocks.paused }));
vi.mock("@/features/agent-machine/server/machines", () => ({ sweepAgentMachines: mocks.machines }));

import { sweepRevokedRuntimes } from "./sweep-revoked-runtimes";

const step = { run: vi.fn((_id: string, run: () => unknown) => run()) };
const sweep = () => (sweepRevokedRuntimes as unknown as (context: { step: typeof step }) => Promise<unknown>)({ step });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
  mocks.revoked.mockResolvedValue({ sandboxIds: [], failed: 0 });
  mocks.removed.mockResolvedValue({ removed: 1, waiting: 0 });
});
afterEach(() => vi.unstubAllEnvs());

it("sweeps revoked runtimes and removed connections in one step, every 5 minutes", async () => {
  expect(await sweep()).toEqual({ sandboxIds: [], failed: 0, connections: { removed: 1, waiting: 0 } });
  expect(step.run).toHaveBeenCalledOnce();
  expect(mocks.paused).toHaveBeenCalledWith("internal");
  expect(mocks.machines).toHaveBeenCalledWith("internal");
  expect((sweepRevokedRuntimes as unknown as { config: { triggers: unknown } }).config.triggers).toEqual([{ cron: "*/5 * * * *" }]);
});

it.each([["revoked", "removed"], ["removed", "revoked"]] as const)("a failed %s sweep fails the step, after the %s one has run", async (failing, other) => {
  mocks[failing].mockRejectedValue(new Error("Convex unavailable"));
  let isDone = false;
  mocks[other].mockImplementation(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); isDone = true; });
  await expect(sweep()).rejects.toThrow("Convex unavailable");
  expect(isDone).toBe(true);
});
