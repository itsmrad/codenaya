"use client";

import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../convex/_generated/api";
import { showcasePath } from "../hooks/use-remix";
import { ShowcaseCard } from "./showcase-card";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A creator's name, totals and published projects. */
export const CreatorProfile = ({
  profile,
}: {
  profile: NonNullable<FunctionReturnType<typeof api.showcase.getProfile>>;
}) => {
  const { handle, name, avatarUrl, entries } = profile;
  const total = (key: "upvotes" | "importCount" | "viewCount") =>
    entries.reduce((sum, entry) => sum + entry[key], 0);

  return (
    <>
      <div className="mb-10 flex items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {avatarUrl && <img src={avatarUrl} alt="" className="size-14 shrink-0 rounded-full" />}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] break-words">{name}</h1>
          <p className="text-sm break-all text-muted-foreground">@{handle}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {[
              count(entries.length, "project", "projects"),
              count(total("upvotes"), "upvote", "upvotes"),
              count(total("importCount"), "remix", "remixes"),
              count(total("viewCount"), "view", "views"),
            ].join(" · ")}
          </p>
        </div>
      </div>
      <h2 className="sr-only">Projects</h2>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((entry) => (
          <ShowcaseCard key={entry._id} project={entry} href={showcasePath(entry._id)} />
        ))}
      </div>
    </>
  );
};
