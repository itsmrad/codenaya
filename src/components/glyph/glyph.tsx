import type { CSSProperties } from "react";

import { GLYPHS, type GlyphData, type GlyphFrame, type GlyphName } from "./glyphs";

/** Cells between two frames on the strip: wide enough that a neighbour never shows in the padding. */
const PITCH = 10;
const FRAME_MS = 140;

/** Path for each legend character, drawn from the cell's top left corner. */
const CELLS: Record<string, string> = {
  "#": "h1v1h-1z",
  "0": "h1v1h-1zm0 .5a.5.5 0 0 0 1 0a.5.5 0 0 0-1 0z",
  "1": "h1v1a1 1 0 0 1-1-1z",
  "3": "h1a1 1 0 0 1-1 1z",
  "7": "m1 0v1h-1a1 1 0 0 1 1-1z",
  "9": "a1 1 0 0 1 1 1h-1z",
  o: "m0 .5a.5.5 0 0 1 1 0a.5.5 0 0 1-1 0z",
  x: "m.5 0l.5.5l-.5.5l-.5-.5z",
};

const framePath = (frame: GlyphFrame, left: number) =>
  frame
    .flatMap((row, y) => Array.from(row, (cell, x) => (cell in CELLS ? `M${left + x} ${y}${CELLS[cell]}` : "")))
    .join("");

// Steps a strip of frames sideways, so any number of glyphs share one keyframe rule and no timers.
const CSS = `@media (prefers-reduced-motion:no-preference){.glyph-strip{animation:glyph-step var(--glyph-play)}}
@keyframes glyph-step{from{transform:none}to{transform:translateX(var(--glyph-end))}}`;

export interface GlyphProps {
  name: GlyphName;
  /** Pixels. Cells snap to whole pixels, so 16 draws 3 px cells. */
  size?: number;
  /** Plays the frames. People who ask for reduced motion get the still frame. */
  animate?: boolean;
  /** Announced name. Leave it out when nearby text already says it. */
  label?: string;
  className?: string;
}

export function Glyph({ name, size = 16, animate = false, label, className }: GlyphProps) {
  const { frames, still, once }: GlyphData = GLYPHS[name];
  const playing = animate && frames.length > 1;
  const cell = Math.max(1, Math.floor(size / 5));
  const inset = Math.floor((size - cell * 5) / 2) / cell;
  const shift = (frame: number) => `translateX(${-PITCH * frame}px)`;

  return (
    <>
      {/* Outside the svg, where React moves it to the head and keeps one copy. */}
      {playing && <style href="glyph" precedence="default">{CSS}</style>}
      <svg
        viewBox={`${-inset} ${-inset} ${size / cell} ${size / cell}`}
        width={size}
        height={size}
        fill="currentColor"
        className={className}
        {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      >
        {playing ? (
          // Keyed so a new state starts at its own first frame.
          <g
            key={name}
            className="glyph-strip"
            style={
              {
                transform: shift(still),
                "--glyph-end": `${-PITCH * (once ? frames.length - 1 : frames.length)}px`,
                "--glyph-play": `${frames.length * FRAME_MS}ms steps(${frames.length}${once ? ",jump-none" : ""}) ${once ? 1 : "infinite"}`,
              } as CSSProperties
            }
          >
            {frames.map((frame, i) => (
              <path key={i} d={framePath(frame, i * PITCH)} />
            ))}
          </g>
        ) : (
          <path d={framePath(frames[still], 0)} />
        )}
      </svg>
    </>
  );
}
