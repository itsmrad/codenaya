"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { useHasStaffPicks, useShowcaseFeed, useShowcaseRankingTime, useShowcaseTopCreators, type ShowcaseSort } from "../hooks/use-showcase";
import { showcasePath } from "../hooks/use-remix";
import {
  TECH_STACK_OPTIONS,
  DESIGN_STYLE_OPTIONS,
  CATEGORY_OPTIONS,
} from "../constants/tags";
import { profilePath } from "../handle";
import { ProfileButton } from "./profile-button";
import { ShowcaseCard } from "./showcase-card";

const SEARCH_DEBOUNCE_MS = 250;
const SORT_LABELS: Record<ShowcaseSort, string> = { newest: "New", week: "This week", upvotes: "Top", imports: "Popular", picks: "Staff picks" };

/** Taller on a phone, to touch. */
const FILTER_TAG = "cursor-pointer px-2 py-0 text-[11px] max-sm:min-h-8 max-sm:px-3";

/** The full community showcase: search, sort, tag filters and a paginated card grid. */
export const ShowcaseFeed = () => {
  const [sortBy, setSortBy] = useState<ShowcaseSort>("newest");
  const isWeekly = sortBy === "week";
  const hasPicks = useHasStaffPicks();
  const now = useShowcaseRankingTime(isWeekly);
  const creators = useShowcaseTopCreators(now, isWeekly);
  const [showcaseSearch, setShowcaseSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | undefined>(undefined);
  const [selectedTech, setSelectedTech] = useState<string[]>([]);
  const [selectedDesign, setSelectedDesign] = useState<string[]>([]);
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(showcaseSearch), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [showcaseSearch]);

  const { results, status, loadMore, searching } = useShowcaseFeed({
    search: debouncedSearch,
    sortBy,
    now,
    category: selectedCategory,
    techStack: selectedTech,
    designStyle: selectedDesign,
  });

  const hasActiveFilters = selectedCategory || selectedTech.length > 0 || selectedDesign.length > 0;

  return (
    <div className="flex flex-col gap-8 lg:flex-row">
      <div className="min-w-0 flex-1">
        {/* Header + Search + Sort */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
          <div className="relative w-full sm:w-auto sm:flex-1 sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search"
              aria-label="Search showcase"
              value={showcaseSearch}
              onChange={(e) => setShowcaseSearch(e.target.value)}
              className="h-8 pl-8"
            />
          </div>

          {/* Sort */}
          <div className="flex items-center p-0.5 bg-muted/30 rounded-lg border border-border/40">
            {(["newest", "week", "upvotes", "imports", ...(hasPicks ? ["picks"] : [])] as ShowcaseSort[]).map((s) => (
              <button
                key={s}
                onClick={() => setSortBy(s)}
                disabled={searching}
                title={searching ? "Search results are ordered by best match" : undefined}
                aria-pressed={!searching && sortBy === s}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors disabled:opacity-50 disabled:pointer-events-none ${
                  !searching && sortBy === s
                    ? "bg-background text-foreground shadow-sm dark:bg-accent"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {SORT_LABELS[s]}
              </button>
            ))}
          </div>

          {/* Filter toggle */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className={cn((showFilters || hasActiveFilters) && "border-brand/40 bg-brand/5 text-brand dark:border-brand/40 dark:bg-brand/5")}
          >
            Filters{hasActiveFilters ? " ●" : ""}
          </Button>
          <ProfileButton />
        </div>

        {/* Filter panel */}
        {showFilters && (
          <div className="mb-4 p-3 rounded-xl border border-border/40 bg-card/50 space-y-3">
            {/* Category */}
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Category</p>
              <div className="flex flex-wrap gap-1">
                {CATEGORY_OPTIONS.map((cat) => (
                  <Badge
                    key={cat.value}
                    asChild
                    variant={selectedCategory === cat.value ? "default" : "outline"}
                    className={FILTER_TAG}
                  >
                    <button type="button" aria-pressed={selectedCategory === cat.value} onClick={() => setSelectedCategory(selectedCategory === cat.value ? undefined : cat.value)}>
                      {cat.label}
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
            {/* Tech */}
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Tech stack</p>
              <div className="flex flex-wrap gap-1">
                {TECH_STACK_OPTIONS.map((tag) => (
                  <Badge
                    key={tag}
                    asChild
                    variant={selectedTech.includes(tag) ? "default" : "outline"}
                    className={FILTER_TAG}
                  >
                    <button type="button" aria-pressed={selectedTech.includes(tag)} onClick={() => setSelectedTech((prev) => prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag])}>
                      {tag}
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
            {/* Design */}
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Design style</p>
              <div className="flex flex-wrap gap-1">
                {DESIGN_STYLE_OPTIONS.map((tag) => (
                  <Badge
                    key={tag}
                    asChild
                    variant={selectedDesign.includes(tag) ? "default" : "outline"}
                    className={FILTER_TAG}
                  >
                    <button type="button" aria-pressed={selectedDesign.includes(tag)} onClick={() => setSelectedDesign((prev) => prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag])}>
                      {tag}
                    </button>
                  </Badge>
                ))}
              </div>
            </div>
            {hasActiveFilters && (
              <button
                onClick={() => { setSelectedCategory(undefined); setSelectedTech([]); setSelectedDesign([]); }}
                className="text-[11px] text-muted-foreground hover:text-foreground transition-colors"
              >
                Clear all
              </button>
            )}
          </div>
        )}

        {/* Grid */}
        {results.length === 0 && status !== "CanLoadMore" ? (
          <div className="py-16 text-center">
            <p className="text-sm text-muted-foreground">
              {status === "LoadingFirstPage" || status === "LoadingMore"
                ? "Loading..."
                : searching || hasActiveFilters
                  ? "No projects match your filters"
                  : sortBy === "week"
                    ? "No activity this week yet. Explore New to find projects."
                    : "No showcase projects yet"}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {results.map((project) => (
              <ShowcaseCard
                key={project._id}
                project={project}
                href={showcasePath(project._id)}
              />
            ))}
          </div>
        )}

        {(status === "CanLoadMore" || status === "LoadingMore") && (
          <div className="mt-6 flex justify-center">
            <Button
              variant="outline"
              size="sm"
              onClick={loadMore}
              disabled={status === "LoadingMore"}
            >
              {status === "LoadingMore" ? "Loading..." : "Load more"}
            </Button>
          </div>
        )}
      </div>
      {isWeekly && <aside className="lg:w-44 lg:shrink-0" aria-label="Top creators this week">
        <h2 className="text-sm font-medium">Top creators</h2>
        <p className="mt-1 text-xs text-muted-foreground">This week</p>
        {creators === undefined ? (
          <p className="mt-3 text-xs text-muted-foreground">Loading...</p>
        ) : creators.length === 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">Creators will appear as projects get upvotes and remixes.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {creators.map((creator, index) => (
              <li key={index} className="flex items-center justify-between gap-2 text-sm">
                {creator.handle ? (
                  <Link href={profilePath(creator.handle)} className="truncate underline underline-offset-4 hover:text-foreground">
                    {creator.name}
                  </Link>
                ) : (
                  <span className="truncate">{creator.name}</span>
                )}
                <span className="text-xs text-muted-foreground" aria-label={`${creator.score} weekly points`}>{creator.score}</span>
              </li>
            ))}
          </ol>
        )}
      </aside>}
    </div>
  );
};
