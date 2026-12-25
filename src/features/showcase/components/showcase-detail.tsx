"use client";

import { useCallback, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConvexAuth } from "convex/react";
import { toast } from "sonner";
import {
  ArrowUpIcon,
  ArrowDownIcon,
  DownloadIcon,
  EyeIcon,
  GitForkIcon,
  LinkIcon,
  Share2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { badgeSnippets } from "@/lib/badge-snippets";
import { copyToClipboard } from "@/lib/clipboard";
import { convexErrorMessage } from "@/lib/convex-error";
import { ProjectCover } from "@/components/project-cover";
import { SIGN_IN_URL } from "@/features/auth/constants";

import { profilePath } from "../handle";
import type { ShowcaseProject } from "../types";
import {
  useShowcaseById,
  useUserVote,
  useVote,
  useIncrementView,
  useImportToWorkspace,
} from "../hooks/use-showcase";
import { authRedirectUrl, showcasePath, useRemix } from "../hooks/use-remix";

/** One id per browser, so a signed-out visitor's views count once (#269). */
const ANONYMOUS_ID_KEY = "codenaya_anonymous_id";

interface ShowcaseDetailProps {
  project: ShowcaseProject;
  /** Element for the title, e.g. `DialogTitle` inside a dialog. */
  TitleAs?: React.ElementType;
}

/**
 * A showcase project's screenshot, details, votes and actions (Copy link,
 * Remix). Shared by the dashboard dialog and the public /showcase/[id] page.
 */
export const ShowcaseDetail = ({ project, TitleAs = "h1" }: ShowcaseDetailProps) => {
  const router = useRouter();
  const vote = useVote();
  const incrementView = useIncrementView();
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const importToWorkspace = useImportToWorkspace();
  const { remix, isRemixing } = useRemix(
    showcasePath(project._id),
    useCallback(
      () => importToWorkspace({ showcaseProjectId: project._id }),
      [importToWorkspace, project._id],
    ),
  );

  // Live query for realtime vote counts
  const liveProject = useShowcaseById(project._id);
  const userVote = useUserVote(project._id);

  // Use live data when available, fall back to prop
  const displayProject = liveProject ?? project;

  // Count views once per user or anonymous browser
  useEffect(() => {
    if (isAuthLoading) return;

    let anonymousId: string | undefined;
    if (!isAuthenticated) {
      try {
        const stored = localStorage.getItem(ANONYMOUS_ID_KEY);
        if (stored) {
          anonymousId = stored;
        } else {
          anonymousId = `anon_${crypto.randomUUID()}`;
          localStorage.setItem(ANONYMOUS_ID_KEY, anonymousId);
        }
      } catch {
        // localStorage unavailable
      }
    }

    incrementView({ id: project._id, anonymousId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project._id, isAuthenticated, isAuthLoading]);

  const handleVote = async (direction: "up" | "down") => {
    if (isAuthLoading) return;
    if (!isAuthenticated) {
      router.push(authRedirectUrl(SIGN_IN_URL, showcasePath(project._id)));
      return;
    }
    try {
      await vote({ showcaseProjectId: displayProject._id, vote: direction });
    } catch (error) {
      toast.error(convexErrorMessage(error, "Failed to vote"));
    }
  };

  const copyLink = () =>
    copyToClipboard(new URL(showcasePath(project._id), window.location.origin).toString(), "Link copied");

  const copyRemixBadge = (format: "markdown" | "html") =>
    copyToClipboard(
      badgeSnippets("remix", window.location.origin, showcasePath(project._id))[format],
      "Badge copied",
    );

  return (
    <>
      <div className="aspect-video w-full bg-muted/20 overflow-hidden">
        {displayProject.previewUrl ? (
          <img
            src={displayProject.previewUrl}
            alt={displayProject.title}
            className="size-full object-cover"
          />
        ) : (
          <ProjectCover seed={displayProject._id} className="size-full" />
        )}
      </div>

      <div className="p-6 space-y-5">
        <div className="flex flex-col gap-2 text-left">
          <TitleAs className="text-xl font-bold break-words">{displayProject.title}</TitleAs>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            {displayProject.ownerAvatarUrl && (
              <img
                src={displayProject.ownerAvatarUrl}
                alt={displayProject.ownerName}
                className="size-5 rounded-full"
              />
            )}
            <span>
              by{" "}
              {displayProject.ownerHandle ? (
                <Link
                  href={profilePath(displayProject.ownerHandle)}
                  className="underline underline-offset-4 transition-colors hover:text-foreground"
                >
                  {displayProject.ownerName}
                </Link>
              ) : (
                displayProject.ownerName
              )}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 border border-border/50 rounded-lg p-0.5">
            <Button
              size="sm"
              variant={userVote === "up" ? "default" : "ghost"}
              className="h-8 px-3 gap-1.5"
              aria-label={`Upvote (${displayProject.upvotes})`}
              aria-pressed={userVote === "up"}
              onClick={() => handleVote("up")}
            >
              <ArrowUpIcon className="size-3.5" />
              {displayProject.upvotes}
            </Button>
            <div className="w-px h-5 bg-border/40" />
            <Button
              size="sm"
              variant={userVote === "down" ? "default" : "ghost"}
              className="h-8 px-3 gap-1.5"
              aria-label={`Downvote (${displayProject.downvotes})`}
              aria-pressed={userVote === "down"}
              onClick={() => handleVote("down")}
            >
              <ArrowDownIcon className="size-3.5" />
              {displayProject.downvotes}
            </Button>
          </div>

          <div className="flex items-center gap-2 sm:ml-auto">
            <Button variant="outline" onClick={copyLink} className="gap-2">
              <LinkIcon className="size-4" />
              Copy link
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Share">
                  <Share2Icon className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={copyLink}>Copy link</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="flex items-center justify-between gap-3">
                  Remix badge
                  <img src="/badges/remix-on-codenaya.svg" alt="" className="h-5 w-auto" />
                </DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => copyRemixBadge("markdown")}>
                  Copy Markdown
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => copyRemixBadge("html")}>
                  Copy HTML
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              onClick={remix}
              disabled={isRemixing || isAuthLoading}
              className="gap-2"
            >
              <GitForkIcon className="size-4" />
              {isRemixing ? "Remixing..." : "Remix"}
            </Button>
          </div>
        </div>

        {displayProject.description && (
          <p className="text-sm text-muted-foreground leading-relaxed">
            {displayProject.description}
          </p>
        )}

        <div className="space-y-3">
          {displayProject.techStack.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                Tech stack
              </p>
              <div className="flex flex-wrap gap-1.5">
                {displayProject.techStack.map((tag) => (
                  <Badge key={tag} variant="secondary" className="text-xs">
                    {tag}
                  </Badge>
                ))}
              </div>
            </div>
          )}
          {displayProject.designStyle.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">
                Design style
              </p>
              <div className="flex flex-wrap gap-1.5">
                {displayProject.designStyle.map((tag) => (
                  <Badge key={tag} variant="outline" className="text-xs">
                    {tag}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-4 text-xs text-muted-foreground py-2 border-t border-border/40">
          <span className="flex items-center gap-1">
            <EyeIcon className="size-3.5" />
            {displayProject.viewCount} {displayProject.viewCount === 1 ? "view" : "views"}
          </span>
          <span className="flex items-center gap-1">
            <DownloadIcon className="size-3.5" />
            {displayProject.importCount} {displayProject.importCount === 1 ? "import" : "imports"}
          </span>
        </div>
      </div>
    </>
  );
};
