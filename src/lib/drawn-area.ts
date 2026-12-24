export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Smaller than this in both directions, it was a click. */
const CLICK_SIZE = 8;

/** The box around a drawn line, in the units of its points; a click has no size. */
export const areaOf = (points: { x: number; y: number }[]): Area => {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const area = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
  return area.width < CLICK_SIZE && area.height < CLICK_SIZE ? { ...area, width: 0, height: 0 } : area;
};
