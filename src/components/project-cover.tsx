import { cn } from "@/lib/utils";

import { coverImage, type CoverScene } from "./cover-art";

interface ProjectCoverProps {
  /** Stable id the cover is drawn from. */
  seed: string;
  /** A fixed scene, e.g. a template's; otherwise the seed picks one. */
  scene?: CoverScene;
  className?: string;
}

/**
 * The picture of a project without a screenshot: a small landscape drawn from its id (cover-art.ts).
 * It is as wide as the box or up to 48 px wider, so that every dot lands on whole half pixels.
 */
export const ProjectCover = ({ seed, scene, className }: ProjectCoverProps) => (
  <div
    aria-hidden
    className={cn("project-cover bg-[length:round(up,100%,48px)_auto] bg-center [image-rendering:pixelated]", className)}
    style={{ backgroundImage: `url(${coverImage(seed, scene)})` }}
  />
);
