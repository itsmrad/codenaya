// @vitest-environment happy-dom
import { Allotment } from "allotment";
import { act, Activity, type ComponentProps, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Panes } from "./panes";

/** The box is 768px high all the time, and is reported once per observer, as a browser does. */
class Observer {
  constructor(private report: (entries: unknown[]) => void) {}
  observe() {
    const size = [{ inlineSize: 600, blockSize: 768 }];
    act(() => this.report([{ contentBoxSize: size, borderBoxSize: size, contentRect: { width: 600, height: 768 } }]));
  }
  disconnect() {}
}

let root: Root;
let host: HTMLElement;
const show = (mode: "visible" | "hidden", logs: boolean) =>
  act(async () => root.render(createElement(Activity, { mode } as ComponentProps<typeof Activity>,
    createElement(Panes, { vertical: true, defaultSizes: [300, 150] } as ComponentProps<typeof Panes>,
      createElement(Allotment.Pane, { key: "app", minSize: 100 } as ComponentProps<typeof Allotment.Pane>, "app"),
      createElement(Allotment.Pane, { key: "logs", minSize: 100, maxSize: 500, visible: logs } as ComponentProps<typeof Allotment.Pane>, "logs")))));
const heights = () => [...host.querySelectorAll<HTMLElement>(".split-view-view")].map(({ style }) => parseFloat(style.height));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", Observer);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([false, true])("fills its box again after the page was left and shown again, logs open: %s", async (logs) => {
  await show("visible", logs);
  const before = heights();
  expect(before[0] + before[1]).toBe(768);
  for (let i = 0; i < 2; i++) {
    await show("hidden", logs);
    await show("visible", logs);
    expect(heights()).toEqual(before);
  }
  // Closed panes open again at a size of their own.
  await show("visible", true);
  expect(heights()[1]).toBeGreaterThanOrEqual(100);
});
