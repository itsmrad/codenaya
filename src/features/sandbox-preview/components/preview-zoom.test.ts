// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { PreviewFrame } from "./preview-zoom";
import type { PreviewZoom } from "../utils/preview-zoom";

it("scales the same frame element, so a zoom never reloads the app", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private report: (entries: unknown[]) => void) {}
    observe() { this.report([{ contentRect: { width: 600, height: 900 } }]); }
    disconnect() {}
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (zoom: PreviewZoom) => act(async () => {
    const props: ComponentProps<typeof PreviewFrame> = {
      deviceWidth: null,
      zoom,
      children: (style) => createElement("iframe", { style }),
    };
    root.render(createElement(PreviewFrame, props));
  });

  await render(1);
  const frame = host.querySelector("iframe")!;
  expect(frame.style.transform).toBe("");

  await render(0.5);
  expect(host.querySelector("iframe")).toBe(frame);
  expect(frame.style).toMatchObject({ width: "1200px", height: "1800px", transform: "scale(0.5)" });
  expect(frame.parentElement!.style.width).toBe("600px");

  await render(1);
  expect(host.querySelector("iframe")).toBe(frame);
  expect(frame.style.transform).toBe("");

  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
