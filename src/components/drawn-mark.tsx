import { areaOf } from "@/lib/drawn-area";

export type Point = { x: number; y: number };

/** Half a number's size: closer to the edge, it would be cut off. */
const EDGE = 12;

/** A drawn line, light under dark so it shows on any app, or a pin, with the note's number. */
export const DrawnMark = ({ points, number }: { points: Point[]; number?: number }) => {
  const { x, y, width, height } = areaOf(points);
  const isPin = width + height === 0;
  const line = points.map((point) => `${point.x},${point.y}`).join(" ");
  return (
    <>
      {!isPin && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full fill-none" strokeLinecap="round" strokeLinejoin="round">
          <polyline points={line} className="stroke-white" strokeWidth={6} />
          <polyline points={line} className="stroke-brand" strokeWidth={3} />
        </svg>
      )}
      {(number || isPin) && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute flex size-6 -translate-1/2 items-center justify-center rounded-full border-2 border-white bg-brand text-xs font-medium text-brand-foreground"
          style={{ left: Math.max(x, EDGE), top: Math.max(y, EDGE) }}
        >
          {number}
        </span>
      )}
    </>
  );
};
