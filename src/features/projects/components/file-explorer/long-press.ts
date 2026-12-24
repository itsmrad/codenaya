/** Hold this long to count as a press-and-hold, matching a typical touch menu. */
export const LONG_PRESS_MS = 500;
/** Finger travel that turns a hold into a scroll, so the menu stays shut. */
export const LONG_PRESS_SLOP_PX = 10;

export const movedPastSlop = (
  start: { x: number; y: number },
  current: { x: number; y: number },
  slop = LONG_PRESS_SLOP_PX,
) => {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  return dx * dx + dy * dy > slop * slop;
};

export const isTouchPointer = (pointerType: string) =>
  pointerType === "touch" || pointerType === "pen";
