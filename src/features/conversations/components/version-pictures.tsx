import { useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { format } from "date-fns";

import type { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

import type { Checkpoint } from "../hooks/use-checkpoints";

type Pictures = FunctionReturnType<typeof api.checkpoints.pictures>;

export interface VersionStep {
  /** Null: the project as it is now. */
  id: Id<"checkpoints"> | null;
  title: string;
  /** When the picture is from, or that there is none. */
  note: string;
  url?: string;
}

/**
 * The versions from the oldest to now, or null with fewer than two different pictures: nothing
 * to step through. A checkpoint is the state BEFORE its run, so its title says so.
 */
export const versionSteps = (checkpoints: Checkpoint[], { now, versions }: Pictures): VersionStep[] | null => {
  if (new Set([...versions, ...(now ? [now] : [])].map(({ url }) => url)).size < 2) return null;
  const pictureOf = new Map(versions.map((version) => [version.checkpointId, version]));
  const entries = [
    ...[...checkpoints].reverse().map(({ _id, messageId, label, version }) => ({
      id: _id,
      // Without a run, the label already says what it was before.
      title: `${version === undefined ? "" : `v${version} · `}${messageId ? `Before: ${label || "an agent run"}` : label}`,
      picture: pictureOf.get(_id),
    })),
    { id: null, title: "Now", picture: now ?? undefined },
  ];
  return entries.map(({ id, title, picture }, index) => {
    if (!picture) return { id, title, note: "No picture of this version" };
    const date = format(picture.takenAt, "MMM d, h:mm a");
    const same = entries[index - 1]?.picture?.url === picture.url;
    return { id, title, note: same ? `No new picture since ${date}` : `Picture from ${date}`, url: picture.url };
  });
};

/** One large picture and a slider over the versions (#352). Moving it changes nothing in the project. */
export const VersionPictures = ({
  steps,
  chosen,
  onChoose,
}: {
  steps: VersionStep[];
  chosen: VersionStep["id"];
  onChoose: (id: VersionStep["id"]) => void;
}) => {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const found = steps.findIndex(({ id }) => id === chosen);
  // A checkpoint can go while the window is open.
  const index = found === -1 ? steps.length - 1 : found;
  const { title, note, url } = steps[index];
  const isBroken = url !== undefined && broken.has(url);
  const text = isBroken ? "The picture couldn't be loaded" : note;
  // Loaded ahead, so the next step shows at once.
  const near = new Set([steps[index - 1], steps[index + 1]].flatMap((step) => (step?.url && step.url !== url ? [step.url] : [])));
  return (
    <figure className="space-y-2">
      <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-md border bg-muted text-sm text-muted-foreground">
        {url && !isBroken ? (
          // eslint-disable-next-line @next/next/no-img-element -- Convex storage URL
          <img
            key={url}
            src={url}
            // The project page can require it (COEP), as for the chat's pictures.
            crossOrigin="anonymous"
            alt={`The app's first page. ${title}`}
            onError={() => setBroken((urls) => new Set(urls).add(url))}
            className="size-full object-cover object-top"
          />
        ) : (
          text
        )}
        {[...near].map((next) => (
          // eslint-disable-next-line @next/next/no-img-element -- Convex storage URL
          <img key={next} src={next} crossOrigin="anonymous" alt="" className="hidden" />
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={steps.length - 1}
        value={index}
        onChange={(event) => onChoose(steps[Number(event.target.value)].id)}
        aria-label="Version"
        aria-valuetext={`${title}. ${text}`}
        className="block h-6 w-full cursor-pointer rounded-sm accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11"
      />
      <figcaption className="text-xs text-muted-foreground">
        <span className="block truncate text-sm text-foreground" title={title}>{title}</span>
        {text}
      </figcaption>
    </figure>
  );
};
