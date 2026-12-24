// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { useOpenedOnce } from "./use-opened-once";

it("is false until the first opening, then stays true", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const Probe = ({ open }: { open: boolean }) => String(useOpenedOnce(open));
  const render = (open: boolean) => {
    act(() => root.render(createElement(Probe, { open })));
    return host.textContent;
  };
  expect([render(false), render(true), render(false)]).toEqual(["false", "true", "true"]);
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
