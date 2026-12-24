// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("motion/react", async (original) => ({ ...(await original<object>()), useReducedMotion: () => true }));

import { NO_ACTIVITY, addActivity, type ActivityBatch } from "../utils/preview-inspector";
import { PreviewPane } from "./preview-pane";

const APP = "https://4000-abc.e2b.app";
const activityOf = (batch: Partial<ActivityBatch>) =>
  addActivity(NO_ACTIVITY, { messages: { entries: [], skipped: 0 }, requests: { entries: [], skipped: 0 }, ...batch });
const activity = activityOf({
  messages: {
    entries: [
      { level: "log", text: "<img src=x onerror=alert(1)> https://evil.example" },
      { level: "warn", text: "Careful" },
      { level: "error", text: "Boom\n" + "  at line\n".repeat(20) + "last line" },
    ],
    skipped: 3,
  },
  requests: {
    entries: [
      { method: "GET", url: `${APP}/api/todos?page=2`, status: 200, outcome: "done", ms: 12 },
      { method: "POST", url: "https://api.example/pay", status: 500, outcome: "done", ms: 1500 },
      { method: "GET", url: `${APP}/gone`, status: 0, outcome: "failed", ms: 3 },
      { method: "GET", url: `${APP}/left`, status: 0, outcome: "cancelled", ms: 3 },
      { method: "GET", url: "https://cdn.example/x", status: 0, outcome: "done", ms: 3 },
    ],
    skipped: 0,
  },
});

type Props = ComponentProps<typeof PreviewPane>;
let root: ReturnType<typeof createRoot>;
const handlers = { onTabChange: vi.fn(), onHide: vi.fn(), onClearLogs: vi.fn(), onClearActivity: vi.fn(), onAsk: vi.fn() };
const render = (props: Partial<Props>) =>
  act(async () =>
    root.render(createElement(PreviewPane, {
      status: "running", tab: "console", logs: "", activity, silent: false, canRestart: true, appOrigin: APP, ...handlers, ...props,
    })),
  );
const text = () => document.body.textContent;
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((one) => one.textContent === name || one.getAttribute("aria-label") === name)!;
const click = (name: string) => act(async () => button(name).click());
const type = (label: string, value: string) =>
  act(async () => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.values(handlers).forEach((handler) => handler.mockClear());
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("offers the three views as tabs, and hides", async () => {
  await render({});
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  expect(tabs.map((tab) => [tab.textContent, tab.getAttribute("aria-selected")])).toEqual([
    ["Logs", "false"], ["Console", "true"], ["Network", "false"],
  ]);
  await act(async () => tabs[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
  expect(handlers.onTabChange).toHaveBeenCalledWith("network");
  await click("Hide logs");
  expect(handlers.onHide).toHaveBeenCalledOnce();
});

it("shows what the app writes as text only", async () => {
  await render({});
  expect(text()).toContain("<img src=x onerror=alert(1)> https://evil.example");
  expect(document.querySelector("img, a")).toBeNull();
  expect(text()).toContain("3 older messages not shown");
});

it("marks levels with more than colour, folds long messages and filters", async () => {
  await render({});
  expect(document.querySelector('[role="img"][aria-label="Error"]')).not.toBeNull();
  expect(document.querySelector('[role="img"][aria-label="Warning"]')).not.toBeNull();
  expect(text()).not.toContain("last line");
  await click("Show more");
  expect(text()).toContain("last line");

  await click("Warnings");
  expect(document.querySelectorAll("li")).toHaveLength(1);
  expect(text()).toContain("Careful");
  await click("All");
  await type("Filter messages", "BOOM");
  expect(document.querySelectorAll("li")).toHaveLength(1);
  await type("Filter messages", "nothing like it");
  expect(text()).toContain("No messages match the filter.");
  await click("Clear console");
  expect(handlers.onClearActivity).toHaveBeenCalledExactlyOnceWith("messages");
});

it("lists requests with failed ones named as such", async () => {
  await render({ tab: "network" });
  const rows = [...document.querySelectorAll("tbody tr")].map((row) => ({
    cells: [...row.querySelectorAll("td")].map((cell) => cell.textContent),
    failed: row.querySelector('[role="img"][aria-label="Failed"]') !== null,
  }));
  expect(rows).toEqual([
    { cells: ["GET", "/api/todos?page=2", "200", "12 ms"], failed: false },
    { cells: ["POST", "api.example/payAsk the agent to fix this", "500", "1.5 s"], failed: true },
    { cells: ["GET", "/goneAsk the agent to fix this", "No answer", "3 ms"], failed: true },
    { cells: ["GET", "/left", "Cancelled", "3 ms"], failed: false },
    { cells: ["GET", "cdn.example/x", "Hidden", "3 ms"], failed: false },
  ]);
  await click("Clear requests");
  expect(handlers.onClearActivity).toHaveBeenCalledExactlyOnceWith("requests");
});

it("asks the agent only on a click, and not while it is busy", async () => {
  await render({ tab: "network" });
  expect(handlers.onAsk).not.toHaveBeenCalled();
  await click("Ask the agent to fix this");
  expect(handlers.onAsk).toHaveBeenCalledExactlyOnceWith("POST https://api.example/pay: 500");
  await render({ tab: "network", onAsk: null });
  expect(button("Ask the agent to fix this").disabled).toBe(true);
});

it("says why there is nothing to show", async () => {
  await render({ activity: NO_ACTIVITY });
  expect(text()).toContain("No messages yet.");
  await render({ activity: NO_ACTIVITY, tab: "network" });
  expect(text()).toContain("No requests yet.");
  await render({ activity: NO_ACTIVITY, silent: true });
  expect(text()).toContain("This preview can't report its messages. Restart the preview.");
  await render({ activity: NO_ACTIVITY, silent: true, canRestart: false });
  expect(text()).not.toContain("Restart the preview.");
  await render({ activity: NO_ACTIVITY, silent: true, status: "booting" });
  expect(text()).toContain("Nothing to show until the preview is running.");
});
