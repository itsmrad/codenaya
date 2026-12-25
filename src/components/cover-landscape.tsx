"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useTheme } from "next-themes";

import { cn } from "@/lib/utils";

import type { LandscapeEdge } from "./cover-art";

/**
 * A project's cover printed on the page itself: no frame, and its dots thin out at `edge`.
 * The press loads after the page, so it costs the first load nothing.
 */
export const CoverLandscape = ({ seed, edge, className }: { seed: string; edge: LandscapeEdge; className?: string }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  // The small one stays as on the dashboard card.
  const night = edge === "bottom" && resolvedTheme === "dark";

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = canvas?.parentElement;
    if (!canvas || !box) return;
    let observer: ResizeObserver | null = null;
    let left = false;
    import("./cover-art").then(({ landscapeDots, printLandscape }) => {
      if (left) return;
      const dots = landscapeDots(seed, night);
      observer = new ResizeObserver(() => {
        const { cols, rows, dot, pixels } = printLandscape(dots, box.clientWidth, box.clientHeight, edge, night);
        if (!cols || !rows) return;
        canvas.width = cols;
        canvas.height = rows;
        canvas.style.width = `${cols * dot}px`;
        canvas.style.height = `${rows * dot}px`;
        canvas.getContext("2d")?.putImageData(new ImageData(pixels, cols, rows), 0, 0);
      });
      observer.observe(box);
    }, () => {}); // Only a picture: the page works without it.
    return () => {
      left = true;
      observer?.disconnect();
    };
  }, [seed, edge, night]);

  return (
    <div aria-hidden="true" className={cn("relative overflow-hidden", className)}>
      <canvas ref={canvasRef} className="absolute top-0 left-0 max-w-none [image-rendering:pixelated]" />
    </div>
  );
};

/** A page with nothing to show yet: the project's landscape, large, and the words on the ground below it. */
export const LandscapePage = ({ seed, children }: { seed: string; children: ReactNode }) => (
  <div className="@container flex size-full flex-col overflow-x-hidden overflow-y-auto bg-background">
    <CoverLandscape seed={seed} edge="bottom" className="min-h-40 flex-1" />
    <div className="flex shrink-0 flex-col gap-x-6 gap-y-5 px-5 pt-4 pb-6 @2xl:flex-row @2xl:items-start @2xl:px-12 @2xl:pt-[18px] @2xl:pb-11">
      {children}
    </div>
  </div>
);

export const LANDSCAPE_TITLE = "text-[26px] leading-8 font-semibold tracking-[-0.035em] text-foreground @2xl:text-[34px] @2xl:leading-10";
