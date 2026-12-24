// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ConnectionNotice } from "./connection-notice";

/** The Convex client's connection, which the test drops and restores. */
const connection = vi.hoisted(() => ({ up: false, ever: false, listeners: new Set<() => void>() }));
const client = vi.hoisted(() => ({
  connectionState: () => ({ isWebSocketConnected: connection.up, hasEverConnected: connection.ever }),
  subscribeToConnectionState: (listener: () => void) => {
    connection.listeners.add(listener);
    return () => connection.listeners.delete(listener);
  },
}));
const session = vi.hoisted(() => ({ isSignedIn: true }));
vi.mock("convex/react", () => ({ useConvex: () => client }));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => session }));

let root: Root;
let host: HTMLElement;
const render = () => act(async () => root.render(createElement(ConnectionNotice)));
const setConnection = (up: boolean) =>
  act(async () => {
    connection.up = up;
    connection.ever ||= up;
    connection.listeners.forEach((listener) => listener());
  });
const setOnline = async (online: boolean) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  await act(async () => window.dispatchEvent(new Event(online ? "online" : "offline")));
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  connection.up = false;
  connection.ever = false;
  session.isSignedIn = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("says nothing while first connecting, or about a short blip", async () => {
  await render();
  await pass(10_000);
  expect(host.textContent).toBe("");
  await setConnection(true);
  await setConnection(false);
  await pass(1_000);
  await setConnection(true);
  await pass(10_000);
  expect(host.textContent).toBe("");
});

it("says Reconnecting, then offline while the browser is, and goes away by itself", async () => {
  await render();
  await setConnection(true);
  await setConnection(false);
  await pass(4_000);
  const region = host.querySelector("[aria-live=polite]")!;
  expect(region.textContent).toBe("Reconnecting to Codenaya…");
  await setOnline(false);
  expect(region.textContent).toBe("You’re offline");
  await setOnline(true);
  expect(region.textContent).toBe("Reconnecting to Codenaya…");
  await setConnection(true);
  expect(region.textContent).toBe("");
});

it("says nothing to a signed-out visitor", async () => {
  session.isSignedIn = false;
  await render();
  await setOnline(false);
  await pass(10_000);
  expect(host.textContent).toBe("");
});
