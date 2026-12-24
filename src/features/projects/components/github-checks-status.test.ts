// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { GithubChecksStatus } from "./github-checks-status";

vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: null }) }));

const fetchMock = vi.fn<() => Promise<Response>>();
let observed: (entries: { intersectionRatio: number }[]) => void;
let hidden = false;
let host: HTMLDivElement;
let root: Root;

const NONE = { state: "none", total: 0, failedCount: 0, failed: [] };
const some = (state: "running" | "passed" | "failed", total: number) => ({ state, total, failedCount: Number(state === "failed"), failed: [] });
const reply = (body: object, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const text = () => host.querySelector('[role="status"]')?.textContent;
/** In steps, because React renders and plans the next request only between `act` calls. */
const wait = async (ms: number) => {
  for (let left = ms; left > 0; left -= 10_000) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 10_000)));
  }
};
const show = async (intersectionRatio: number) => {
  act(() => observed([{ intersectionRatio }]));
  await wait(1);
};
const draw = () =>
  act(async () => root.render(createElement(GithubChecksStatus, {
    projectId: "p1" as Id<"projects">, repo: "acme/app", sha: "abcdef123456",
  })));

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000_000 });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock.mockReset());
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: typeof observed) { observed = callback; }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("asks only while it can be seen, every 30 seconds while checks run, and stops once the result stays the same", async () => {
  fetchMock.mockImplementation(() => reply({ state: "running", total: 2, failedCount: 0, failed: [] }));
  await draw();
  await wait(60_000);
  expect(fetchMock).not.toHaveBeenCalled();

  await show(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(text()).toBe("Checks are running");
  await wait(29_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await wait(1_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  // A collapsed pane, then a hidden tab.
  await show(0);
  await wait(300_000);
  hidden = true;
  await show(1);
  await wait(300_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  fetchMock.mockImplementation(() => reply({ state: "passed", total: 2, failedCount: 0, failed: [] }));
  hidden = false;
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await wait(1);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(text()).toBe("All 2 checks passed");
  await wait(600_000);
  expect(fetchMock).toHaveBeenCalledTimes(7);
  await wait(600_000);
  expect(fetchMock).toHaveBeenCalledTimes(7);
});

test("a pass is corrected when GitHub starts later checks that fail", async () => {
  fetchMock.mockImplementation(() => reply(some("passed", 1)));
  await draw();
  await show(1);
  expect(text()).toBe("The check passed");
  fetchMock.mockImplementation(() => reply(some("running", 2)));
  await wait(30_000);
  expect(text()).toBe("Checks are running");
  // Longer than a result takes to settle, then the same gap again.
  await wait(300_000);
  fetchMock.mockImplementation(() => reply(some("passed", 2)));
  await wait(30_000);
  expect(text()).toBe("All 2 checks passed");
  fetchMock.mockImplementation(() => reply(some("failed", 3)));
  await wait(30_000);
  expect(text()).toBe("1 of 3 checks failed");
});

test("names each failed check as text, with its link", async () => {
  fetchMock.mockImplementation(() => reply({
    state: "failed", total: 25, failedCount: 21,
    failed: [{ name: "<b>build</b>", url: "https://github.com/acme/app/runs/1", reason: "timed out" }],
  }));
  await draw();
  await show(1);
  expect(text()).toBe("21 of 25 checks failed");
  const list = host.querySelector('[aria-label="Failed checks"]')!;
  expect(list.textContent).toBe("<b>build</b> timed outand 20 more on GitHub");
  expect(list.querySelector("a")?.href).toBe("https://github.com/acme/app/runs/1");
  expect(list.querySelector("a")?.rel).toBe("noopener noreferrer");
});

test("no checks may still start for two minutes, however old the push looks", async () => {
  fetchMock.mockImplementation(() => reply(NONE));
  await draw();
  await show(1);
  expect(text()).toBe("No checks for this commit so far");
  await wait(600_000);
  expect(text()).toBe("No checks ran for this commit");
  expect(fetchMock).toHaveBeenCalledTimes(5);
});

test("keeps asking through a lost connection, an outage and a slow answer", async () => {
  fetchMock.mockImplementation(() => reply(some("running", 2)));
  await draw();
  await show(1);
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  await wait(30_000);
  expect(text()).toContain("See if you are online");
  fetchMock.mockImplementation(() => reply({ error: "GitHub couldn't be reached. Try again in a few minutes." }, 502));
  await wait(30_000);
  expect(text()).toContain("GitHub couldn't be reached");
  fetchMock.mockImplementation(() => new Promise(() => {}));
  await wait(40_000);
  expect(text()).toContain("GitHub is taking too long");
  fetchMock.mockImplementation(() => reply(some("passed", 2)));
  await wait(30_000);
  expect(text()).toBe("All 2 checks passed");
});

test("an error that waiting won't fix is said once, without asking again until the user does", async () => {
  fetchMock.mockImplementation(() => reply({ error: "GitHub's rate limit was reached. Try again in a few minutes." }, 429));
  await draw();
  await show(1);
  expect(text()).toContain("GitHub's rate limit was reached");
  await wait(600_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);

  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Check again"]')!.click());
  await wait(1);
  expect(text()).toContain("See if you are online");

  fetchMock.mockImplementation(() => reply({ error: "Reconnect GitHub in your account settings.", code: "GITHUB_NOT_LINKED" }, 400));
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Check again"]')!.click());
  await wait(1);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Reconnect GitHub in your account settings.");
});
