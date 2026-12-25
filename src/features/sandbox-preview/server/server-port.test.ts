import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ isPortOpen: vi.fn() }));
vi.mock("./dev-server", () => ({ isPortOpen: mocks.isPortOpen }));

import type { Sandbox } from "./provider/types";
import { waitForServerPort } from "./server-port";

const sandbox = {} as Sandbox;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.isPortOpen.mockReset();
});
afterEach(() => vi.useRealTimers());

/** Resolves with the port and how long it took. */
const timed = async (port: Promise<number | null>) => {
  const start = Date.now();
  const result = port.then((found) => ({ found, ms: Date.now() - start }));
  await vi.runAllTimersAsync();
  return result;
};

it("looks again as soon as the output names the port, not at the next scan (#338)", async () => {
  let detected: number | null = null;
  mocks.isPortOpen.mockImplementation(async (_sandbox, port) => port === detected);
  setTimeout(() => { detected = 6006; }, 250);

  const { found, ms } = await timed(waitForServerPort(sandbox, () => detected));

  expect(found).toBe(6006);
  expect(ms).toBeLessThan(500);
});

it("leaves a scan the output has overtaken", async () => {
  let detected: number | null = null;
  mocks.isPortOpen.mockImplementation(async (_sandbox, port) => {
    const open = port === detected;
    detected = 6006;
    return open;
  });

  expect((await timed(waitForServerPort(sandbox, () => detected))).found).toBe(6006);
  expect(mocks.isPortOpen.mock.calls.map(([, port]) => port)).toEqual([5173, 6006]);
});

it("doesn't take a printed port as ready until it accepts a connection", async () => {
  const start = Date.now();
  mocks.isPortOpen.mockImplementation(async (_sandbox, port) => port === 6006 && Date.now() - start >= 2_000);

  const { found, ms } = await timed(waitForServerPort(sandbox, () => 6006));

  expect(found).toBe(6006);
  expect(ms).toBe(3_000);
});

it("finds the real port when the output names a wrong one", async () => {
  const start = Date.now();
  mocks.isPortOpen.mockImplementation(async (_sandbox, port) => port === 3000 && Date.now() - start >= 1_000);

  expect((await timed(waitForServerPort(sandbox, () => 6006))).found).toBe(3000);
});

it("gives up within the time limit when the printed port never answers", async () => {
  mocks.isPortOpen.mockResolvedValue(false);

  const { found, ms } = await timed(waitForServerPort(sandbox, () => 6006, 6_000));

  expect(found).toBeNull();
  expect(ms).toBe(6_000);
});

it("scans the usual ports every 1.5 s for a server that prints none", async () => {
  const start = Date.now();
  mocks.isPortOpen.mockImplementation(async (_sandbox, port) => port === 8080 && Date.now() - start >= 2_000);

  const { found, ms } = await timed(waitForServerPort(sandbox, () => null));

  expect(found).toBe(8080);
  expect(ms).toBe(3_000);
});

it("waits for a saved port only, whatever the output names", async () => {
  mocks.isPortOpen.mockResolvedValue(false);

  expect((await timed(waitForServerPort(sandbox, () => 6006, 5_000, 5000))).found).toBeNull();
  expect(new Set(mocks.isPortOpen.mock.calls.map(([, port]) => port))).toEqual(new Set([5000]));
});
