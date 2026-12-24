"use client";

import { useDeferredValue, useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

import { coverImage, isDrawn, type CoverScene } from "./cover-art";

interface ProjectCoverProps {
  /** Stable id the cover is drawn from. */
  seed: string;
  /** A fixed scene, e.g. a template's; otherwise the seed picks one. */
  scene?: CoverScene;
  className?: string;
}

const noopSubscribe = () => () => {};

/**
 * The picture of a project without a screenshot: a small landscape drawn from its id (cover-art.ts).
 * It is as wide as the box or up to 48 px wider, so that every dot lands on whole half pixels.
 * One takes up to 12 ms to draw, so a new one follows in a deferred render, which gives way between covers.
 */
export const ProjectCover = ({ seed, scene, className }: ProjectCoverProps) => {
  // The server sends the picture, so hydration starts with it too.
  const hydrating = useSyncExternalStore(noopSubscribe, () => false, () => true);
  const drawnSeed = useDeferredValue(seed, hydrating || isDrawn(seed) ? undefined : "");

  return (
    <div
      aria-hidden
      className={cn(
        "project-cover bg-[length:round(up,100%,48px)_auto] bg-center [image-rendering:pixelated]",
        !drawnSeed && "bg-muted",
        className,
      )}
      style={drawnSeed ? { backgroundImage: `url(${coverImage(drawnSeed, scene)})` } : undefined}
    />
  );
};
