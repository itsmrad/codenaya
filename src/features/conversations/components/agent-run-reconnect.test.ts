// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AgentRun } from "./agent-run";

/** The Convex client's connection, which the test drops and restores. */
const connection = vi.hoisted(() => ({ up: true, listeners: new Set<() => void>() }));
const client = vi.hoisted(() => ({
  connectionState: () => ({ isWebSocketConnected: connection.up }),
  subscribeToConnectionState: (listener: () => void) => {
    connection.listeners.add(listener);
    return () => connection.listeners.delete(listener);
  },
}));
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), useConvex: () => client }));
vi.mock("../hooks/use-checkpoints", () => ({ useRunChanges: () => undefined, useRestoreInfo: () => undefined }));
vi.mock("../hooks/use-conversations", () => ({ useLiveText: () => undefined }));

let root: Root;
let host: HTMLElement;
const render = (status: "processing" | "completed") =>
  act(async () => root.render(createElement(AgentRun, { steps: [], status, startedAt: 0, completedAt: 1_000 })));
const setConnection = (up: boolean) =>
  act(async () => {
    connection.up = up;
    connection.listeners.forEach((listener) => listener());
  });
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  connection.up = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("says Reconnecting while the connection is lost, however long, and stops at once when it is back", async () => {
  await render("processing");
  expect(host.textContent).toContain("Thinking…");
  await setConnection(false);
  await pass(4_000);
  expect(host.querySelector("button")!.textContent).toContain("Reconnecting…");
  expect(host.querySelector("[role=status]")!.textContent).toBe("Reconnecting…");
  await pass(11 * 60_000);
  expect(host.querySelector("button")!.textContent).toContain("Reconnecting…");
  expect(host.textContent).not.toMatch(/Stopped responding|Taking longer/);
  await setConnection(true);
  expect(host.textContent).not.toContain("Reconnecting…");
});

it("believes the browser when it says it is offline, before the client notices", async () => {
  await render("processing");
  const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(async () => window.dispatchEvent(new Event("offline")));
  await pass(4_000);
  expect(host.textContent).toContain("Reconnecting…");
  onLine.mockRestore();
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(host.textContent).not.toContain("Reconnecting…");
});

it("says nothing about a short blip, or in a finished run", async () => {
  await render("processing");
  await setConnection(false);
  await pass(1_000);
  await setConnection(true);
  await pass(10_000);
  expect(host.textContent).not.toContain("Reconnecting…");
  await render("completed");
  await setConnection(false);
  await pass(10_000);
  expect(host.textContent).not.toContain("Reconnecting…");
});
