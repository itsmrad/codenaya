import { useSyncExternalStore } from "react";

/**
 * How much of the page's bottom the on-screen keyboard covers, in px. Phones lay
 * the page out as if the keyboard were not there, so anything pinned to the
 * bottom sits under it. A pinch zoom also shrinks the visual viewport; that is
 * not a keyboard.
 */
export const keyboardInset = (
  innerHeight: number,
  viewport: Pick<VisualViewport, "height" | "offsetTop" | "scale"> | null,
) =>
  viewport && Math.abs(viewport.scale - 1) < 0.01
    ? Math.max(0, Math.round(innerHeight - viewport.height - viewport.offsetTop))
    : 0;

const subscribe = (onChange: () => void) => {
  window.visualViewport?.addEventListener("resize", onChange);
  window.visualViewport?.addEventListener("scroll", onChange);
  return () => {
    window.visualViewport?.removeEventListener("resize", onChange);
    window.visualViewport?.removeEventListener("scroll", onChange);
  };
};

export const useKeyboardInset = () =>
  useSyncExternalStore(
    subscribe,
    () => keyboardInset(window.innerHeight, window.visualViewport),
    () => 0,
  );
