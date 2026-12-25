"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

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
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground/50" />
            <input
              type="text"
              placeholder="Search"
              aria-label="Search showcase"
              value={showcaseSearch}
              onChange={(e) => setShowcaseSearch(e.target.value)}
              className="w-full h-8 pl-8 pr-3 rounded-lg bg-muted/30 border border-border/40 text-xs text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-brand/30 focus:border-brand/40 transition-all"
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
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors disabled:opacity-50 disabled:pointer-events-none ${
                  !searching && sortBy === s
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {SORT_LABELS[s]}
              </button>
            ))}
          </div>

          {/* Filter toggle */}
          <button
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium transition-colors ${
              showFilters || hasActiveFilters
                ? "border-brand/40 text-brand bg-brand/5"
                : "border-border/40 text-muted-foreground hover:text-foreground"
            }`}
          >
            Filters{hasActiveFilters ? " ●" : ""}
          </button>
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
                    className="cursor-pointer text-[11px] px-2 py-0"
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
              <p className="text-xs text-muted-foreground">Tech Stack</p>
              <div className="flex flex-wrap gap-1">
                {TECH_STACK_OPTIONS.map((tag) => (
                  <Badge
                    key={tag}
                    asChild
                    variant={selectedTech.includes(tag) ? "default" : "outline"}
                    className="cursor-pointer text-[11px] px-2 py-0"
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
              <p className="text-xs text-muted-foreground">Design Style</p>
              <div className="flex flex-wrap gap-1">
                {DESIGN_STYLE_OPTIONS.map((tag) => (
                  <Badge
                    key={tag}
                    asChild
                    variant={selectedDesign.includes(tag) ? "default" : "outline"}
                    className="cursor-pointer text-[11px] px-2 py-0"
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
