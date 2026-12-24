import { afterEach, expect, test, vi } from "vitest";
import { useShowcaseFeed, useShowcaseRankingTime } from "./use-showcase";

const mocks = vi.hoisted(() => ({
  paginated: vi.fn((..._args: unknown[]) => ({ results: [], status: "LoadingFirstPage", loadMore: vi.fn() })),
  now: undefined as number | undefined,
  effect: undefined as (() => (() => void) | undefined) | undefined,
}));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useState: () => [mocks.now, (value: number | undefined) => { mocks.now = value; }],
  useEffect: (effect: () => (() => void) | undefined) => { mocks.effect = effect; },
}));
vi.mock("convex/react", () => ({ usePaginatedQuery: mocks.paginated, useMutation: vi.fn(), useQuery: vi.fn() }));

afterEach(() => vi.useRealTimers());

test("the weekly time holds while the view is open and is fresh on the next opening", () => {
  vi.useFakeTimers({ now: 1_000 });
  useShowcaseRankingTime(true);
  const close = mocks.effect!()!;
  vi.advanceTimersByTime(0);
  expect(mocks.now).toBe(1_000);
  vi.advanceTimersByTime(600_000);
  expect(mocks.now).toBe(1_000);
  close();
  expect(mocks.now).toBeUndefined();
  useShowcaseRankingTime(true);
  mocks.effect!();
  vi.advanceTimersByTime(0);
  expect(mocks.now).toBe(601_000);
});

test("the weekly list waits for its time", () => {
  useShowcaseFeed({ search: "", sortBy: "week" });
  expect(mocks.paginated.mock.calls[0][1]).toBe("skip");
});
