// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { showBrowserNotification } from "@/hooks/use-build-signals";
import { readStoredAlerts } from "@/lib/push/stored-alerts";

import { DeviceAlerts } from "./device-alerts";

const { convex, toastError } = vi.hoisted(() => ({
  convex: { query: vi.fn(), mutation: vi.fn() },
  toastError: vi.fn(),
}));
vi.mock("convex/react", () => ({ useConvex: () => convex }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const ALL = { needsYou: true, finished: true, failed: true };

let host: HTMLDivElement;
let root: Root;
/** The browser's own subscription, or null. */
let subscription: { endpoint: string; toJSON: () => object; unsubscribe: () => Promise<boolean> } | null;
const requestPermission = vi.fn();
const register = vi.fn();
const pageNotification = vi.fn();

const pushManager = {
  getSubscription: async () => subscription,
  subscribe: async () =>
    (subscription ??= {
      endpoint: ENDPOINT,
      toJSON: () => ({ keys: { p256dh: "p", auth: "a" } }),
      unsubscribe: async () => {
        subscription = null;
        return true;
      },
    }),
};
const stubBrowser = (permission: NotificationPermission = "default") => {
  const registration = { pushManager };
  vi.stubGlobal("Notification", Object.assign(pageNotification, { permission, requestPermission }));
  vi.stubGlobal("PushManager", class {});
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistration: async () => registration, ready: Promise.resolve(registration), register },
  });
};

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));
const render = async () => {
  await act(async () => root.render(createElement(DeviceAlerts)));
  await settle();
};
const switches = () =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="switch"]')].map((button) => ({
    name: document.querySelector(`label[for="${button.id}"]`)?.textContent,
    on: button.getAttribute("aria-checked") === "true",
    description: document.getElementById(button.getAttribute("aria-describedby")!)?.textContent,
    disabled: button.disabled,
    button,
  }));
const press = async (name: string) => {
  await act(async () => switches().find((item) => item.name === name)!.button.click());
  await settle();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Newer Node versions put an empty one of their own over the test DOM's.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  subscription = null;
  vi.clearAllMocks();
  requestPermission.mockImplementation(async () => {
    Object.assign(Notification, { permission: "granted" });
    return "granted";
  });
  convex.query.mockResolvedValue({ publicKey: "key", alerts: null });
  convex.mutation.mockResolvedValue(null);
  stubBrowser();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.unstubAllGlobals();
});

test("is absent without keys, and when the server doesn't know it yet", async () => {
  convex.query.mockResolvedValue({ publicKey: null, alerts: null });
  await render();
  expect(host.innerHTML).toBe("");
  await act(async () => root.unmount());
  root = createRoot(host);
  convex.query.mockRejectedValue(new Error("Could not find public function"));
  await render();
  expect(host.innerHTML).toBe("");
});

test("is off and asks for nothing until it is turned on, then has a switch per kind", async () => {
  await render();
  expect(switches()).toMatchObject([{ name: "Alerts on this device", on: false, disabled: false }]);
  expect(requestPermission).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();

  await press("Alerts on this device");
  expect(requestPermission).toHaveBeenCalledOnce();
  expect(convex.mutation.mock.calls.at(-1)![1]).toEqual({ endpoint: ENDPOINT, p256dh: "p", auth: "a", ...ALL });
  expect(switches().map(({ name, on }) => [name, on])).toEqual([
    ["Alerts on this device", true], ["Needs you", true], ["Finished", true], ["Failed", true],
  ]);

  await press("Finished");
  expect(convex.mutation.mock.calls.at(-1)![1]).toMatchObject({ ...ALL, finished: false });
  expect(readStoredAlerts()).toEqual({ ...ALL, finished: false });
});

test("takes the place of the page's own notification while it is on", async () => {
  await render();
  await press("Alerts on this device");
  showBrowserNotification("Your app is ready", {});
  expect(pageNotification).not.toHaveBeenCalled();

  await press("Alerts on this device");
  expect(subscription).toBeNull();
  expect(convex.mutation.mock.calls.at(-1)![1]).toEqual({ endpoint: ENDPOINT });
  expect(switches().map(({ on }) => on)).toEqual([false]);
  showBrowserNotification("Your app is ready", {});
  expect(pageNotification).toHaveBeenCalledOnce();
});

test("stays off when the person says no, and says how to allow it", async () => {
  requestPermission.mockImplementation(async () => {
    Object.assign(Notification, { permission: "denied" });
    return "denied";
  });
  await render();
  await press("Alerts on this device");
  expect(convex.mutation).not.toHaveBeenCalled();
  expect(switches()).toMatchObject([
    { on: false, disabled: true, description: expect.stringContaining("Allow them for this site") },
  ]);
});

test("leaves nothing behind when it can't be saved", async () => {
  convex.mutation.mockRejectedValue(new Error("offline"));
  await render();
  await press("Alerts on this device");
  expect(toastError).toHaveBeenCalledOnce();
  expect(subscription).toBeNull();
  expect(readStoredAlerts()).toBeNull();
  expect(switches()).toMatchObject([{ on: false, disabled: false }]);
});

test.each([
  { name: "an iPhone's browser", agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", says: "Add to Home Screen" },
  { name: "a browser without push", agent: "Mozilla/5.0 (X11; Linux x86_64)", says: "This browser can't show alerts" },
])("says what to do in $name", async ({ agent, says }) => {
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
  await render();
  expect(switches()).toMatchObject([{ disabled: true, description: expect.stringContaining(says) }]);
});
