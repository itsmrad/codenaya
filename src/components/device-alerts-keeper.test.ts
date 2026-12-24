// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { storeAlerts } from "@/lib/push/stored-alerts";

import { DeviceAlertsKeeper } from "./device-alerts-keeper";

const mocks = vi.hoisted(() => ({
  userId: undefined as string | null | undefined,
  convex: {},
  push: vi.fn(),
  stop: vi.fn(async () => {}),
  renew: vi.fn(async () => {}),
}));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ userId: mocks.userId }) }));
vi.mock("convex/react", () => ({
  useConvex: () => mocks.convex,
  useConvexAuth: () => ({ isAuthenticated: Boolean(mocks.userId) }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => mocks }));
vi.mock("@/lib/push/device", () => ({ stopDeviceAlerts: mocks.stop, renewDeviceAlerts: mocks.renew }));

let root: Root;
const workers = new EventTarget();
const show = async (userId: string | null | undefined) => {
  mocks.userId = userId;
  await act(async () => root.render(createElement(DeviceAlertsKeeper)));
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  // Newer Node versions put an empty one of their own over the test DOM's.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: workers });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.unstubAllGlobals();
});

test("does nothing where alerts are off", async () => {
  await show("user_alice");
  await show(null);
  expect(mocks.renew).not.toHaveBeenCalled();
  expect(mocks.stop).not.toHaveBeenCalled();
});

test("renews them for a signed-in person and ends them at sign-out", async () => {
  storeAlerts({ needsYou: true, finished: true, failed: true });
  await show(undefined);
  expect(mocks.stop).not.toHaveBeenCalled();
  await show("user_alice");
  expect(mocks.renew).toHaveBeenCalledOnce();
  expect(mocks.stop).not.toHaveBeenCalled();
  await show(null);
  expect(mocks.stop).toHaveBeenCalledOnce();
});

test("ends them when another person takes over the page", async () => {
  storeAlerts({ needsYou: true, finished: true, failed: true });
  await show("user_alice");
  await show("user_bob");
  expect(mocks.stop).toHaveBeenCalledOnce();
});

test("goes to the project of a tapped alert, unless it is already there", async () => {
  await show("user_alice");
  const tap = (path: string) =>
    workers.dispatchEvent(new MessageEvent("message", { data: { type: "codenaya:open", path } }));
  tap("/projects/p1");
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/projects/p1");
  tap(window.location.pathname);
  expect(mocks.push).toHaveBeenCalledOnce();
});
