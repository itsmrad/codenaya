"use client";

import { memo, useState, type ReactNode } from "react";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";
import { toast } from "sonner";
import { FaGithub } from "react-icons/fa";
import { ExternalLinkIcon, LinkIcon, MessageCircleIcon, MoreHorizontalIcon } from "lucide-react";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { MENU_ITEM } from "@/components/menu-chrome";
import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { ProjectCover } from "@/components/project-cover";
import { cn } from "@/lib/utils";

import { Doc } from "../../../../convex/_generated/dataModel";
import type { LastRunStatus, ProjectCardStatus } from "../utils/project-status";
import { DeleteProjectDialog, ProjectActionsMenu, RenameProjectDialog } from "./project-actions";

type CardProject = Doc<"projects"> & ProjectCardStatus;

const RUN_MARKS: Record<LastRunStatus, { label: string; glyph: GlyphName; color: string }> = {
  running: { label: "Running", glyph: "running", color: "text-brand-text" },
  failed: { label: "Run failed", glyph: "failed", color: "text-destructive" },
  done: { label: "Done", glyph: "done", color: "text-success" },
};

export const Mark = ({ glyph, color, children }: { glyph: GlyphName; color?: string; children: ReactNode }) => (
  <span className={cn("flex shrink-0 items-center gap-1.5", color)}>
    <Glyph name={glyph} size={15} animate={glyph === "running"} />
    {children}
  </span>
);

/** What waits for the user or happened while away; the grid works both out for all its cards. */
interface CardMarks {
  needsYou?: boolean;
  finishedUnseen?: boolean;
}

/**
 * An import under way comes first, then a waiting question, then the last run. A failed
 * import never clears, so it gives way to a run that is going or newly finished.
 */
const Status = ({ project, needsYou, finishedUnseen }: { project: CardProject } & CardMarks) => {
  if (project.importStatus === "importing") return <Mark glyph="running" color="text-brand-text">Importing</Mark>;
  if (needsYou) return <Mark glyph="needsYou" color="font-medium text-foreground">Needs you</Mark>;
  if (project.importStatus === "failed" && !finishedUnseen && project.lastRun !== "running") {
    return <Mark glyph="failed" color="text-destructive">Import failed</Mark>;
  }
  if (!project.lastRun) return null;
  const { label, glyph, color } = RUN_MARKS[project.lastRun];
  return (
    <>
      <Mark glyph={glyph} color={color}>{label}</Mark>
      {finishedUnseen && (
        <span className="shrink-0 rounded-md bg-brand px-1.5 text-[11px] font-medium text-brand-foreground">
          New<span className="sr-only"> since you last opened it</span>
        </span>
      )}
    </>
  );
};

/**
 * A project in the dashboard grid: a picture of its app, or drawn art until there is one, and under it (beside it on phones) the name,
 * status and last edit. The menu holds link actions plus rename (in a dialog), duplicate and delete.
 */
export const ProjectCard = memo(function ProjectCard({
  project,
  className,
  needsYou,
  finishedUnseen,
}: { project: CardProject; className?: string } & CardMarks) {
  const href = `/projects/${project._id}`;
  const [renameOpen, setRenameOpen] = useState(false);
  // Remounts the rename dialog per opening, so it starts from the current name.
  const [renameKey, setRenameKey] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [brokenCover, setBrokenCover] = useState<string>();

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).toString());
      // The URL is owner-only (#260): say so, so it is not mistaken for a share link.
      toast.success("Project URL copied", { description: "Only you can open this link." });
    } catch {
      toast.error("Couldn't copy the project URL");
    }
  };

  return (
    <div className={cn("group relative min-w-0", className)}>
      <Link href={href} className="block rounded-xl outline-none max-sm:flex max-sm:items-center max-sm:gap-3.5 max-sm:pr-9 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background">
        {/* The inner line keeps a night cover apart from the night page. */}
        <div className="relative overflow-hidden rounded-xl shadow-card max-sm:w-24 max-sm:shrink-0 transition-[translate,box-shadow] duration-200 ease-out group-hover:-translate-y-0.5 group-hover:shadow-float after:absolute after:inset-0 after:rounded-xl after:inset-ring after:inset-ring-foreground/10 motion-reduce:transition-none">
          <ProjectCover seed={project._id} className="aspect-16/10" />
          {project.coverUrl && project.coverUrl !== brokenCover && (
            <img
              src={project.coverUrl}
              alt=""
              loading="lazy"
              onError={() => setBrokenCover(project.coverUrl)}
              className="absolute inset-0 size-full bg-card object-cover object-top"
            />
          )}
        </div>
        <div className="min-w-0 sm:mt-3">
          <p className="line-clamp-2 break-words font-medium text-foreground" title={project.name}>{project.name}</p>
          <div className="mt-0.5 flex items-center gap-x-3 text-[13px] text-muted-foreground max-sm:flex-wrap">
            <Status project={project} needsYou={needsYou} finishedUnseen={finishedUnseen} />
            {project.published && <Mark glyph="publish">Published</Mark>}
            {project.unreadComments && (
              <span className="flex shrink-0 items-center gap-1 font-medium text-foreground" title="New comments">
                <MessageCircleIcon aria-hidden="true" className="size-3.5" />
                {project.unreadComments}
                <span className="sr-only">new {project.unreadComments === 1 ? "comment" : "comments"}</span>
              </span>
            )}
            {(project.importStatus === "completed" || project.exportStatus === "completed") && (
              <FaGithub role="img" aria-label="On GitHub" className="size-3.5 shrink-0" />
            )}
            <span className="truncate">{formatDistanceToNowStrict(project.updatedAt, { addSuffix: true })}</span>
          </div>
        </div>
      </Link>

      <ProjectActionsMenu
        project={project}
        onRename={() => {
          setRenameKey((key) => key + 1);
          setRenameOpen(true);
        }}
        onDelete={() => setDeleteOpen(true)}
        trigger={
          <button
            aria-label={`Actions for ${project.name}`}
            className="absolute top-2.5 right-2.5 grid size-8 place-items-center rounded-lg bg-card text-foreground opacity-0 shadow-card transition-opacity outline-none group-hover:opacity-100 hover:bg-accent focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:opacity-100 max-sm:top-1/2 max-sm:-right-3 max-sm:size-11 max-sm:-translate-y-1/2 max-sm:bg-transparent max-sm:opacity-100 max-sm:shadow-none [@media(hover:none)]:opacity-100"
          >
            <MoreHorizontalIcon className="size-4" />
          </button>
        }
      >
        <DropdownMenuItem onClick={() => window.open(href, "_blank", "noopener")} className={MENU_ITEM}>
          <ExternalLinkIcon />
          Open in new tab
        </DropdownMenuItem>
        <DropdownMenuItem onClick={copyLink} className={MENU_ITEM}>
          <LinkIcon />
          Copy project URL
        </DropdownMenuItem>
      </ProjectActionsMenu>
      <RenameProjectDialog key={renameKey} project={project} open={renameOpen} onOpenChange={setRenameOpen} />
      <DeleteProjectDialog project={project} open={deleteOpen} onOpenChange={setDeleteOpen} />
    </div>
  );
});
