"use client";

import { startTransition, useRef, useState, type ReactNode } from "react";
import { ArrowUpDownIcon, SearchIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MENU_CONTENT, MENU_ITEM, MenuHeader } from "@/components/menu-chrome";
import { cn } from "@/lib/utils";

import { Doc } from "../../../../convex/_generated/dataModel";
import { useProjectMarks } from "../hooks/use-project-marks";
import type { ProjectCardStatus } from "../utils/project-status";
import { ProjectCard } from "./project-card";

const SORTS = {
  updated: { label: "Last edited", compare: (a: Doc<"projects">, b: Doc<"projects">) => b.updatedAt - a.updatedAt },
  created: { label: "Newest", compare: (a: Doc<"projects">, b: Doc<"projects">) => b._creationTime - a._creationTime },
  name: { label: "Name", compare: (a: Doc<"projects">, b: Doc<"projects">) => a.name.localeCompare(b.name) },
};
type SortKey = keyof typeof SORTS;

/** Cards shown before "Show all": two rows at the widest layout. Only a longer list has search and sort. */
const COLLAPSED_COUNT = 8;

/** The columns of the pictures; on phones each project is a row. */
const PICTURE_GRID = "grid gap-x-6 gap-y-4 sm:gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

interface ProjectsGridProps {
  projects: (Doc<"projects"> & ProjectCardStatus)[] | undefined;
  /** Stands after the last picture. */
  aside?: ReactNode;
}

/** "Your projects", last edited first; a long list can be searched and sorted. Its controls sit on the tab row when there is room. */
export const ProjectsGrid = ({ projects, aside }: ProjectsGridProps) => {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("updated");
  const [showAll, setShowAll] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const marksOf = useProjectMarks();

  const long = (projects?.length ?? 0) > COLLAPSED_COUNT;
  // A list that shrinks loses its controls, and with them what they were set to.
  const filtered = (projects ?? [])
    .filter((p) => !long || p.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort(SORTS[long ? sort : "updated"].compare);
  // Runs don't move a project up, so one at work, waiting or newly finished stays out of the fold.
  const folded = filtered.filter((p, i) => {
    const { needsYou, finishedUnseen } = marksOf(p);
    return i < COLLAPSED_COUNT || p.lastRun === "running" || needsYou || finishedUnseen;
  });
  const visible = showAll || query ? filtered : folded;

  return (
    <section aria-label="Your projects">
      {long && (
        <div className="mb-5 flex h-9 items-center gap-1 pointer-coarse:h-11 md:absolute md:top-0 md:right-0 md:mb-0">
          <div className="relative flex h-full flex-1 items-center md:w-40 md:flex-none lg:w-52">
            <SearchIcon className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Search projects"
              placeholder="Search projects"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-full w-full rounded-lg bg-muted pr-3 pl-9 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:text-base"
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-1.5 px-3 text-sm font-normal text-muted-foreground">
                <ArrowUpDownIcon className="size-3.5" />
                {SORTS[sort].label}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className={cn(MENU_CONTENT, "w-48")}>
              <MenuHeader>Sort by</MenuHeader>
              <DropdownMenuRadioGroup value={sort} onValueChange={(v) => setSort(v as SortKey)} className="p-1">
                {(Object.keys(SORTS) as SortKey[]).map((key) => (
                  <DropdownMenuRadioItem
                    key={key}
                    value={key}
                    className={cn(MENU_ITEM, "pl-8 data-[state=checked]:text-foreground [&_svg]:fill-brand [&_svg]:text-brand")}
                  >
                    {SORTS[key].label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {projects?.length === 0 ? (
        // Every project is archived, or the archive is still loading for a new account.
        <p className="text-muted-foreground">No projects here.</p>
      ) : projects && filtered.length === 0 ? (
        <div className="py-16 text-center">
          <p role="status" className="break-words text-muted-foreground">No projects match “{query}”</p>
          <Button
            variant="secondary"
            onClick={() => {
              setQuery("");
              searchRef.current?.focus();
            }}
            className="mt-4"
          >
            Clear search
          </Button>
        </div>
      ) : (
        <div className={PICTURE_GRID}>
          {projects
            // A lone project takes two columns, so its row does not look unfinished.
            ? visible.map((project) => <ProjectCard key={project._id} project={project} {...marksOf(project)} className={cn(projects.length === 1 && "lg:col-span-2")} />)
            : [...Array(4)].map((_, i) => (
                <div key={i} className="max-sm:flex max-sm:items-center max-sm:gap-3.5">
                  <div className="aspect-16/10 rounded-xl bg-muted max-sm:w-24" />
                  <div className="flex-1 sm:mt-3">
                    <div className="h-4 w-2/3 rounded bg-muted" />
                    <div className="mt-2 h-3 w-1/3 rounded bg-muted" />
                  </div>
                </div>
              ))}
          {aside}
        </div>
      )}
      {!query && folded.length < filtered.length && (
        // A transition, so drawing many covers at once never holds up the page.
        <Button variant="secondary" onClick={() => startTransition(() => setShowAll((v) => !v))} className="mt-8">
          {showAll ? "Show less" : `Show all ${filtered.length}`}
        </Button>
      )}
    </section>
  );
};
