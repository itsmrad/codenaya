// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { DesignKitName } from "../design-kits";
import { StyleGallery } from "./style-gallery";

let root: Root;
const opener = document.createElement("button");
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.replaceChildren(opener, host);
  root = createRoot(host);
  opener.focus();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it.each([[undefined, "any"], ["quiet-luxury", "quiet-luxury"]] as const)("opens with the focus on the chosen style (%s), and gives it back", async (value, focused) => {
  await act(async () => root.render(createElement(StyleGallery, {
    words: "", value: value as DesignKitName | undefined, onPick: vi.fn(), onClose: vi.fn(),
  })));
  await settle();
  expect(document.activeElement?.getAttribute("role")).toBe("radio");
  expect(document.activeElement?.getAttribute("value")).toBe(focused);

  await act(async () => root.render(null));
  await settle();
  expect(document.activeElement).toBe(opener);
});
