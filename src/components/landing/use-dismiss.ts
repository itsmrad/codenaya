import { useEffect, useEffectEvent, type RefObject } from "react";

/** Closes an open list on a press outside `ref` or Escape. */
export const useDismiss = (open: boolean, ref: RefObject<HTMLElement | null>, close: (byKey: boolean) => void) => {
  const onClose = useEffectEvent(close);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose(true);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, ref]);
};
