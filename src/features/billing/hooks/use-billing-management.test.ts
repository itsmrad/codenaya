import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ now: 0, state: undefined as unknown }));
vi.mock("react", () => ({ useState: (initial: unknown) => [initial] }));
vi.mock("@/hooks/use-now", () => ({ useNow: () => mocks.now }));
vi.mock("convex/react", () => ({ useQuery: () => mocks.state }));

import { useBillingManagement as runManagementHook } from "./use-billing-management";

const DATE = Date.UTC(2026, 11, 9);
const read = (now: number) => {
  mocks.now = now;
  return runManagementHook();
};

it("stops showing the date and offering to continue once the date passes", () => {
  const ends = { hasBillingAccount: true, renewal: "ends", dateMs: DATE, pending: false, canCancel: false, canResume: true, ended: false };
  mocks.state = ends;
  expect(read(DATE - 1)).toEqual(ends);
  expect(read(DATE)).toEqual({ ...ends, renewal: "none", dateMs: null, canResume: false });
  mocks.state = undefined;
  expect(read(DATE)).toBeUndefined();
});
