// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

import { watchWideBlocks } from "./wide-blocks";

afterEach(() => vi.unstubAllGlobals());

it("gives focus and a name only to blocks wider than the reply, also to ones added later", async () => {
  let resized: (entries: { target: Element }[]) => void = () => {};
  const observe = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: typeof resized) { resized = callback; }
    observe = observe;
    disconnect() {}
  });
  const box = document.createElement("div");
  const code = '<div data-streamdown="code-block-body"><pre>x</pre></div>';
  box.innerHTML = code;
  const stop = watchWideBlocks(box)!;
  const width = (scroller: Element, scrollWidth: number) => {
    Object.defineProperties(scroller, { scrollWidth: { value: scrollWidth, configurable: true }, clientWidth: { value: 300, configurable: true } });
    resized([{ target: scroller.firstElementChild! }]);
  };
  const first = box.firstElementChild!;
  width(first, 300);
  expect(first.hasAttribute("tabindex")).toBe(false);
  width(first, 500);
  expect([first.getAttribute("tabindex"), first.getAttribute("aria-label")]).toEqual(["0", "Code, scrolls sideways"]);
  width(first, 300);
  expect(first.getAttributeNames()).toEqual(["data-streamdown"]);

  box.insertAdjacentHTML("beforeend", '<div><table data-streamdown="table"></table></div>');
  await vi.waitFor(() => expect(observe).toHaveBeenCalledTimes(2));
  width(box.lastElementChild!, 500);
  expect(box.lastElementChild!.getAttribute("aria-label")).toBe("Table, scrolls sideways");
  stop();
});
