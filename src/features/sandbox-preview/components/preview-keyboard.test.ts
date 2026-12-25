// @vitest-environment happy-dom
import { MotionGlobalConfig } from "motion/react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PreviewBootSteps } from "./preview-boot-steps";
import { PreviewTerminal } from "./preview-terminal";

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  MotionGlobalConfig.skipAnimations = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("lets Tab and Shift+Tab leave the logs, and keeps the scroll keys", async () => {
  await act(async () => root.render(createElement(PreviewTerminal, { output: "VITE ready\n", onClear: () => {} })));
  const logs = host.querySelector("textarea")!;
  expect(logs.readOnly).toBe(true);

  /** Whether the browser still does what the key normally does, as xterm left it. */
  const press = (key: string, keyCode: number, shiftKey = false) => {
    const event = new KeyboardEvent("keydown", { key, keyCode, shiftKey, bubbles: true, cancelable: true });
    logs.dispatchEvent(event);
    return !event.defaultPrevented;
  };
  expect(press("Tab", 9)).toBe(true);
  expect(press("Tab", 9, true)).toBe(true);

  // xterm took these: the page doesn't scroll, the logs do.
  expect(press("PageUp", 33, true)).toBe(false);
  expect(press("PageDown", 34, true)).toBe(false);
});

it("announces the start steps but not the ticking seconds", async () => {
  vi.useFakeTimers();
  /** What a screen reader gets from the live region. */
  const announced = () => {
    const region = host.querySelector('[role="status"]')!.cloneNode(true) as Element;
    region.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
    return region.textContent;
  };
  const show = (phase: "install" | "start") =>
    act(async () => root.render(createElement(PreviewBootSteps, { projectId: "p1", phase, log: "" })));

  await show("install");
  await act(async () => vi.advanceTimersByTime(1_000));
  const [seen, heard] = [host.textContent, announced()];
  expect(heard).toContain("Install dependencies (in progress)");
  await act(async () => vi.advanceTimersByTime(5_000));
  expect(host.textContent).not.toBe(seen);
  expect(announced()).toBe(heard);

  await show("start");
  expect(announced()).toContain("Start dev server (in progress)");
});

it("goes back to the start steps when the app's picture doesn't load", async () => {
  await act(async () =>
    root.render(createElement(PreviewBootSteps, { projectId: "p1", phase: "install", log: "", cover: "https://files.test/gone" })));
  expect(host.textContent).not.toContain("Start dev server");
  await act(async () => { host.querySelector("img")!.dispatchEvent(new Event("error")); });
  expect(host.textContent).toContain("Start dev server");
});
