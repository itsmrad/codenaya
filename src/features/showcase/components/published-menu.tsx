"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronDownIcon, ExternalLinkIcon, EyeOffIcon, PencilIcon } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Glyph } from "@/components/glyph/glyph";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { convexErrorMessage } from "@/lib/convex-error";

import { useUnpublish } from "../hooks/use-showcase";
import { Id } from "../../../../convex/_generated/dataModel";

/** The IDE navbar's "Published" control: a link to the showcase entry, Update, and Unpublish behind a confirm. */
export const PublishedMenu = ({
  showcaseId,
  changed,
  onUpdate,
  compact,
  className,
  trigger,
}: {
  showcaseId: Id<"showcaseProjects">;
  /** The project's files changed since it was published or last updated. */
  changed: boolean;
  onUpdate: () => void;
  /** On phones: the word and the dot only. */
  compact?: boolean;
  className?: string;
  trigger?: React.ReactNode;
}) => {
  const unpublish = useUnpublish();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleUnpublish = async () => {
    try {
      await unpublish({ id: showcaseId });
      toast.success("Removed from the showcase");
    } catch (err: unknown) {
      toast.error(convexErrorMessage(err, "Failed to unpublish"));
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {trigger ?? <button
            aria-label={changed ? "Published, changed since" : "Published"}
            title={changed ? "Published, changed since" : "Published"}
            className={className}
          >
            {!compact && <Glyph name="publish" size={15} />}
            Published
            {changed && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-brand" />}
            {!compact && <ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />}
          </button>}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {changed && (
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Your project has changed since you published it.
            </DropdownMenuLabel>
          )}
          <DropdownMenuItem onSelect={onUpdate}>
            <PencilIcon />
            Update
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/showcase/${showcaseId}`}>
              <ExternalLinkIcon />
              View in showcase
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmOpen(true)}>
            <EyeOffIcon />
            Unpublish
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unpublish this project?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves the showcase and its page stops working. You can publish it
              again later; its votes are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={handleUnpublish}
            >
              Unpublish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};
