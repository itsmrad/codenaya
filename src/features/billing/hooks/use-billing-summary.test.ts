import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accountAvailability, type AvailabilityInput } from "../entitlement";

// Node has no DOM renderer: keep state and effect lifetimes across renders, as use-sandbox.test does.
const hooks = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: unknown[]; cleanup?: () => void };
  const slots: Slot[] = [];
  let cursor = 0;
  const effects: (() => void)[] = [];
  const next = () => slots[cursor++] ?? (slots[cursor - 1] = {});
  return {
    reset: () => { slots.forEach((slot) => slot.cleanup?.()); slots.length = 0; effects.length = 0; cursor = 0; },
    render: () => { cursor = 0; },
    commit: () => { effects.splice(0).forEach((effect) => effect()); },
    useState: (initial: () => unknown) => {
      const slot = next();
      if (!("value" in slot)) slot.value = initial();
      return [slot.value, (value: unknown) => { slot.value = value; }];
    },
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const slot = next();
      if (slot.deps && deps.every((dep, i) => Object.is(dep, slot.deps?.[i]))) return;
      slot.deps = deps;
      effects.push(() => { slot.cleanup?.(); slot.cleanup = effect(); });
    },
  };
});
vi.mock("react", () => hooks);

const useQuery = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useQuery }));

import { useBillingSummary as runSummaryHook } from "./use-billing-summary";

const NOW = Date.UTC(2026, 10, 19, 23, 30);
const MIDNIGHT = Date.UTC(2026, 10, 20);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let input: AvailabilityInput;
/** Clocks the backend has answered: like Convex, the first render with a new argument gets undefined. */
let answered: Set<number>;

const render = (active = true) => {
  hooks.render();
  const summary = runSummaryHook(active);
  hooks.commit();
  return summary;
};
/** Renders until the current arguments are answered. */
const settle = () => render() ?? render();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  hooks.reset();
  input = { account: null, enabled: true, periodLots: [], activeLots: [], debt: 0, deleted: false, held: false };
  answered = new Set();
  useQuery.mockReset();
  useQuery.mockImplementation((_ref: unknown, args: { now: number } | "skip") => {
    if (args === "skip") return undefined;
    if (answered.has(args.now)) return accountAvailability(input, args.now);
    answered.add(args.now);
    return undefined;
  });
});
afterEach(() => { hooks.reset(); vi.useRealTimers(); });

describe("useBillingSummary", () => {
  it("doesn't reload as minutes pass, and reloads once at the UTC day's reset", () => {
    expect(render()).toBeUndefined();
    expect(render()?.dayResetsAt).toBe(MIDNIGHT);
    for (let minute = 1; minute < 30; minute++) {
      vi.advanceTimersByTime(MINUTE);
      expect(render()?.dayResetsAt).toBe(MIDNIGHT);
    }
    vi.advanceTimersByTime(MINUTE);
    expect(settle()?.dayResetsAt).toBe(MIDNIGHT + DAY);
    expect(answered.size).toBe(2);
  });

  it("reloads when the paid period ends", () => {
    const period = {
      _id: "lot", kind: "current_period" as const, quantity: 2000, consumed: 0, revoked: 0,
      serviceStart: NOW - DAY, serviceEnd: NOW + 90_000, expiresAt: NOW + 90_000,
    };
    input = { ...input, periodLots: [period], activeLots: [period] };
    expect(settle()?.plan).toBe("pro");
    vi.advanceTimersByTime(2 * MINUTE);
    expect(settle()?.plan).toBe("free");
  });

  it("reloads at once when a payment settles a period that started after the page opened", () => {
    expect(settle()?.plan).toBe("free");
    vi.advanceTimersByTime(5 * MINUTE);
    const start = NOW + 4 * MINUTE;
    const period = {
      _id: "lot", kind: "current_period" as const, quantity: 2000, consumed: 0, revoked: 0,
      serviceStart: start, serviceEnd: start + 30 * DAY, expiresAt: start + 30 * DAY,
    };
    input = { ...input, periodLots: [period], activeLots: [period] };
    render();
    vi.advanceTimersByTime(1);
    expect(settle()?.plan).toBe("pro");
  });

  it("keeps no summary of its own: nothing once the query has none, as after a sign-out", () => {
    expect(settle()).toBeDefined();
    useQuery.mockReturnValue(undefined);
    expect(render()).toBeUndefined();
    expect(render(false)).toBeUndefined();
    expect(useQuery).toHaveBeenLastCalledWith(expect.anything(), "skip");
  });
});
