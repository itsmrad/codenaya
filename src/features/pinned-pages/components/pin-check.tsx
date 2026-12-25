import { ChevronRightIcon } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";

import type { Doc } from "../../../../convex/_generated/dataModel";

type PinCheckData = NonNullable<Doc<"messages">["pinCheck"]>;
export interface PinPictures { pinId: string; before: string; after: string }

const RESULTS = { same: "Looks the same", changed: "Looks different", unknown: "Not compared" };

const Pictures = ({ path, before, after }: { path: string } & Omit<PinPictures, "pinId">) => (
  <details className="group/pin mt-0.5 text-[13px]/[19px] text-muted-foreground">
    <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
      Compare the pictures<span className="sr-only"> of {path}</span>
      <ChevronRightIcon className="size-3.5 transition-transform group-open/pin:rotate-90 motion-reduce:transition-none" aria-hidden />
    </summary>
    <div className="mt-2 grid gap-3">
      {[{ label: "Pinned", url: before }, { label: "After this run", url: after }].map(({ label, url }) => (
        <figure key={label} className="min-w-0">
          <a href={url} target="_blank" rel="noreferrer" className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {/* eslint-disable-next-line @next/next/no-img-element -- Convex storage URL */}
            <img
              src={url}
              // As with the other pictures of a chat: the WebContainer preview's page blocks plain cross-origin images.
              crossOrigin="anonymous"
              alt={`${path}, ${label.toLowerCase()}`}
              loading="lazy"
              // The full width of the page, or a change at its side would not show here.
              className="max-h-60 w-full rounded-md border object-cover object-top"
            />
          </a>
          <figcaption className="mt-1">{label}</figcaption>
        </figure>
      ))}
    </div>
    <p className="mt-2">If this is what you wanted, take a new picture under Pinned pages in the preview.</p>
  </details>
);

/** What a run did to the pinned pages (#349), under its card. */
export const PinCheck = ({ check: { state, note, pages }, pictures = [] }: { check: PinCheckData; pictures?: PinPictures[] }) => {
  if (state === "running") {
    return <p role="status" className="text-[13px]/[19px] text-muted-foreground">Comparing your pinned pages with this version...</p>;
  }
  if (note) {
    return <p className="text-[13px]/[19px] text-muted-foreground">Your pinned pages were not compared. {note}</p>;
  }
  if (pages.length === 0) return null;
  return (
    <ul aria-label="Pinned pages after this run" className="space-y-1.5 text-[13.5px]/[19px]">
      {pages.map(({ pinId, path, result, note: pageNote }) => {
        const pair = pictures.find((picture) => picture.pinId === pinId);
        return (
          <li key={pinId} className="flex items-start gap-2">
            <span aria-hidden="true" className="flex h-[19px] w-3.75 shrink-0 items-center justify-center">
              {result === "same"
                ? <Glyph name="done" size={15} className="text-success" />
                : <span className={result === "changed" ? "size-2 rounded-full bg-warning" : "size-2 rounded-full border border-muted-foreground"} />}
            </span>
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="font-mono text-[13px]">{path}</span>
              {pageNote && <p className="text-[13px]/[18px] text-muted-foreground">{pageNote}</p>}
              {result === "changed" && (pair
                ? <Pictures path={path} before={pair.before} after={pair.after} />
                : <p className="text-[13px]/[18px] text-muted-foreground">The pictures are gone. Only the newest change of a page keeps them.</p>)}
            </div>
            <span className="shrink-0 text-[13px] text-muted-foreground">{RESULTS[result]}</span>
          </li>
        );
      })}
    </ul>
  );
};
