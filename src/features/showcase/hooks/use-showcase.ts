import { useEffect, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";

export type ShowcaseSort = "newest" | "upvotes" | "imports" | "week" | "picks";

export type ShowcaseFilters = {
  category?: string;
  techStack?: string[];
  designStyle?: string[];
};

const FEED_PAGE_SIZE = 12;

/**
 * The paginated showcase feed: title search (best match first) for queries of
 * 2+ characters, otherwise every published project in `sortBy` order.
 */
export const useShowcaseFeed = ({
  search,
  sortBy,
  now,
  ...filters
}: ShowcaseFilters & { search: string; sortBy: ShowcaseSort; now?: number }) => {
  const query = search.trim();
  const searching = query.length >= 2;
  // The weekly ranking has no meaning without its time, which arrives after the view opens.
  const waiting = sortBy === "week" && now === undefined;
  const list = usePaginatedQuery(
    api.showcase.list,
    searching || waiting ? "skip" : { sortBy, ...(sortBy === "week" ? { now } : {}), ...filters },
    { initialNumItems: FEED_PAGE_SIZE }
  );
  const results = usePaginatedQuery(
    api.showcase.search,
    searching ? { query, ...filters } : "skip",
    { initialNumItems: FEED_PAGE_SIZE }
  );
  const feed = searching ? results : list;
  return { ...feed, loadMore: () => feed.loadMore(FEED_PAGE_SIZE), searching };
};

/**
 * The time the weekly window ends, fixed for as long as the view stays open:
 * a new time is a new query, which would drop the pages already loaded.
 */
export const useShowcaseRankingTime = (enabled: boolean) => {
  // Date.now() during render is a Cache Components prerender error; fill it after mount.
  const [now, setNow] = useState<number>();
  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => setNow(Date.now()), 0);
    return () => {
      clearTimeout(timer);
      setNow(undefined);
    };
  }, [enabled]);
  return now;
};

/** Skipped unless the weekly view is open: each run reads up to 500 events. */
export const useShowcaseTopCreators = (now: number | undefined, enabled: boolean) =>
  useQuery(api.showcase.getTopCreators, enabled && now !== undefined ? { now, limit: 5 } : "skip");

export const useHasStaffPicks = () => useQuery(api.showcase.hasStaffPicks);

export const useShowcaseById = (id: Id<"showcaseProjects"> | undefined) => {
  return useQuery(api.showcase.getById, id ? { id } : "skip");
};

export const useUserVote = (showcaseProjectId: Id<"showcaseProjects"> | undefined) => {
  return useQuery(
    api.showcase.getUserVote,
    showcaseProjectId ? { showcaseProjectId } : "skip"
  );
};

export const useShowcaseTrending = (limit?: number) => {
  return useQuery(api.showcase.getTrending, { limit });
};

/** What the owner published of this project; null when it isn't published. */
export const useOwnEntry = (projectId: Id<"projects">) => {
  return useQuery(api.showcase.getOwnEntry, { projectId });
};
export type OwnEntry = NonNullable<ReturnType<typeof useOwnEntry>>;

export const usePublish = () => {
  return useMutation(api.showcase.publish);
};

export const useUpdateEntry = () => {
  return useMutation(api.showcase.updateEntry);
};

export const useUnpublish = () => {
  return useMutation(api.showcase.unpublish);
};

export const useVote = () => {
  return useMutation(api.showcase.vote);
};

export const useImportToWorkspace = () => {
  return useMutation(api.showcase.importToWorkspace);
};

export const useIncrementView = () => {
  return useMutation(api.showcase.incrementView);
};

export const useGenerateUploadUrl = () => {
  return useMutation(api.showcase.generateUploadUrl);
};
