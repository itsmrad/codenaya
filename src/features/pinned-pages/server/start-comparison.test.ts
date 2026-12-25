import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { PINNED_PAGE_RATE_LIMIT, resetRateLimits } from "@/lib/rate-limit";

import type { Id } from "../../../../convex/_generated/dataModel";
import { COMPARISON_FAILED } from "../pinned-pages";
import { startComparison } from "./start-comparison";

const mocks = vi.hoisted(() => ({ mutation: vi.fn(), send: vi.fn(), run: vi.fn() }));
vi.mock("@/inngest/client", () => ({ inngest: { send: mocks.send } }));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: mocks.mutation } }));

const start = () => startComparison({
  internalKey: "key", messageId: "m1" as Id<"messages">, step: { run: mocks.run } as unknown as Parameters<typeof startComparison>[0]["step"],
});
const notes = () => mocks.mutation.mock.calls.flatMap(([ref, { note }]) => getFunctionName(ref) === "pinnedPages:finishComparison" ? [note] : []);

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("PINNED_PAGES_ENABLED", "true");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.run.mockReset().mockImplementation((_id: string, fn: () => unknown) => fn());
  mocks.mutation.mockReset().mockResolvedValue("alice");
  mocks.send.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("adds no step and no read to a run while it is off", async () => {
  vi.stubEnv("PINNED_PAGES_ENABLED", "");
  await start();
  expect(mocks.run).not.toHaveBeenCalled();
  expect(mocks.mutation).not.toHaveBeenCalled();
});

test("starts a job only when something is pinned", async () => {
  mocks.mutation.mockResolvedValueOnce(null);
  await start();
  expect(mocks.send).not.toHaveBeenCalled();
  await start();
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ name: "pinned-page/compare", data: { messageId: "m1", userId: "alice" } });
});

test("says so past the limit, and never throws into the run", async () => {
  for (let i = 0; i < PINNED_PAGE_RATE_LIMIT.limit; i++) await start();
  await start();
  expect(mocks.send).toHaveBeenCalledTimes(PINNED_PAGE_RATE_LIMIT.limit);
  expect(notes()).toEqual([expect.stringContaining("which is the limit")]);

  resetRateLimits();
  mocks.send.mockRejectedValueOnce(new Error("down"));
  await start();
  expect(notes().at(-1)).toBe(COMPARISON_FAILED);
  mocks.run.mockRejectedValueOnce(new Error("lost"));
  await expect(start()).resolves.toBeUndefined();
});
