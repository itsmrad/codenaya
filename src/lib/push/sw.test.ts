import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { alertPayload } from "./rules";

const source = readFileSync(join(__dirname, "../../../public/sw.js"), "utf8");

type Tab = { url: string; visibilityState: string; focus: () => void; postMessage: (message: unknown) => void };
const tab = (path: string, visibilityState = "hidden"): Tab => ({
  url: `https://codenaya.test${path}`, visibilityState, focus: vi.fn(), postMessage: vi.fn(),
});

const handlers = new Map<string, (event: unknown) => void>();
const showNotification = vi.fn();
const openWindow = vi.fn();
let tabs: Tab[];
let endpoint: string;

/** Runs `public/sw.js` against a stand-in for the worker's global scope. */
beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  tabs = [];
  endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  new Function("self", source)({
    addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
    skipWaiting: vi.fn(),
    clients: { matchAll: async () => tabs, openWindow },
    registration: { showNotification, pushManager: { getSubscription: async () => ({ endpoint }) } },
  });
});
const fire = async (name: string, event: object) => {
  let work: unknown;
  handlers.get(name)!({ ...event, waitUntil: (promise: unknown) => (work = promise) });
  await work;
};
const alert = alertPayload("finished", "p1");
const push = () => fire("push", { data: { json: () => alert } });
const click = (path: unknown) => fire("notificationclick", { notification: { close: vi.fn(), data: { path } } });

it("never touches how a page loads", () => {
  expect([...handlers.keys()].sort()).toEqual(["install", "notificationclick", "push"]);
});

describe("an alert", () => {
  it("shows with no tab, or only hidden ones", async () => {
    await push();
    tabs = [tab("/")];
    await push();
    expect(showNotification).toHaveBeenCalledTimes(2);
    expect(showNotification).toHaveBeenCalledWith(alert.title, expect.objectContaining({
      body: alert.body, tag: alert.tag, data: { path: "/projects/p1" },
    }));
  });

  it("stays away while Codenaya is on screen, except where Safari would punish that", async () => {
    tabs = [tab("/", "visible")];
    await push();
    expect(showNotification).not.toHaveBeenCalled();
    endpoint = "https://web.push.apple.com/abc";
    await push();
    expect(showNotification).toHaveBeenCalledOnce();
  });
});

describe("a tap", () => {
  it("goes to an open tab of that project", async () => {
    tabs = [tab("/projects/p10"), tab("/projects/p1?view=preview")];
    await click("/projects/p1");
    expect(tabs[0].focus).not.toHaveBeenCalled();
    expect(tabs[1].focus).toHaveBeenCalled();
    expect(tabs[1].postMessage).toHaveBeenCalledWith({ type: "codenaya:open", path: "/projects/p1" });
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens the project when no tab has it", async () => {
    tabs = [tab("/")];
    await click("/projects/p1");
    expect(openWindow).toHaveBeenCalledWith("/projects/p1");
  });

  it.each(["https://evil.example/projects/p1", "//evil.example", "/settings", "/projects/../admin", undefined])(
    "goes nowhere for %s",
    async (path) => {
      await click(path);
      expect(openWindow).not.toHaveBeenCalled();
    },
  );
});
