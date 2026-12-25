"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArchiveIcon, ArchiveRestoreIcon, CopyIcon, PencilIcon, Trash2Icon, XIcon } from "lucide-react";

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
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MENU_CONTENT, MENU_ITEM, MenuHeader } from "@/components/menu-chrome";
import { confirmLeaveEditor } from "@/features/editor/hooks/use-editor-leave-guard";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { cn } from "@/lib/utils";
import { convexErrorMessage } from "@/lib/convex-error";

import { Doc } from "../../../../convex/_generated/dataModel";
import {
  useArchiveProject,
  useDuplicateProject,
  useRemoveProject,
  useRenameProject,
  useUnarchiveProject,
} from "../hooks/use-projects";
import { PROJECT_NAME_MAX_LENGTH, validateProjectName } from "../utils/project-name";

/**
 * A project's dropdown menu: any caller-specific `children` items, then
 * Rename, Duplicate and Delete. Rename and Delete are handed back to the
 * caller, which owns the inline input and the confirm dialog.
 */
export const ProjectActionsMenu = ({
  project,
  trigger,
  children,
  align = "end",
  onRename,
  onDelete,
}: {
  project: Doc<"projects">;
  trigger: React.ReactNode;
  children?: React.ReactNode;
  align?: "start" | "end";
  onRename: () => void;
  onDelete: () => void;
}) => {
  const router = useRouter();
  const duplicateProject = useDuplicateProject();
  const archiveProject = useArchiveProject();
  const unarchiveProject = useUnarchiveProject();
  const archived = project.archivedAt !== undefined;
  // The menu returns focus to its trigger on close, which would blur (and so
  // submit) the rename input it just opened.
  const renaming = useRef(false);

  const handleArchive = async () => {
    try {
      await archiveProject({ id: project._id });
      toast.success(`Archived “${project.name}”`, {
        action: {
          label: "Undo",
          onClick: () => {
            unarchiveProject({ id: project._id }).catch(() =>
              toast.error(`Couldn't restore “${project.name}”`),
            );
          },
        },
      });
    } catch (error) {
      toast.error(convexErrorMessage(error, `Couldn't archive “${project.name}”`));
    }
  };

  const handleUnarchive = async () => {
    try {
      await unarchiveProject({ id: project._id });
      toast.success(`Restored “${project.name}”`);
    } catch (error) {
      toast.error(convexErrorMessage(error, `Couldn't restore “${project.name}”`));
    }
  };

  const handleDuplicate = async () => {
    const toastId = toast.loading("Duplicating…");
    try {
      const copyId = await duplicateProject({ id: project._id });
      toast.success("Project duplicated", {
        id: toastId,
        action: {
          label: "Open",
          onClick: () => {
            const href = `/projects/${copyId}`;
            if (confirmLeaveEditor(href)) router.push(href);
          },
        },
      });
    } catch (error) {
      toast.error("Couldn't duplicate the project", {
        id: toastId,
        description: convexErrorMessage(error, "Nothing was created. Try again."),
      });
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        sideOffset={6}
        // The dashboard's menu look (menu-chrome); callers pass MENU_ITEM on `children`.
        className={cn(MENU_CONTENT, "w-56")}
        onCloseAutoFocus={(e) => {
          if (renaming.current) {
            e.preventDefault();
            renaming.current = false;
          }
        }}
      >
        <MenuHeader>
          <span className="truncate">{project.name}</span>
        </MenuHeader>
        <div className="p-1">
          {children}
          {children && <DropdownMenuSeparator />}
          <DropdownMenuItem
            onSelect={() => {
              renaming.current = true;
              onRename();
            }}
            className={MENU_ITEM}
          >
            <PencilIcon />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={handleDuplicate} className={MENU_ITEM}>
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          {archived ? (
            <DropdownMenuItem onSelect={handleUnarchive} className={MENU_ITEM}>
              <ArchiveRestoreIcon />
              Restore
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={handleArchive} className={MENU_ITEM}>
              <ArchiveIcon />
              Archive
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onDelete} className={cn(MENU_ITEM, "focus:bg-destructive/10")}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** Confirms and deletes a project. `onDeleting` runs once the delete is sent. */
export const DeleteProjectDialog = ({
  project,
  open,
  onOpenChange,
  onDeleting,
}: {
  project: Doc<"projects">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleting?: () => void;
}) => {
  const removeProject = useRemoveProject();

  const handleDelete = () => {
    const pending = removeProject({ id: project._id });
    onOpenChange(false);
    onDeleting?.();
    pending.then(
      () => toast.success(`Deleted “${project.name}”`),
      () => toast.error(`Couldn't delete “${project.name}”`, { description: "It is still in your projects. Try again." }),
    );
  };

  return (
    // The rename window's look: a "Project" strip, a large title and a
    // tinted footer, with the destructive action in place of Save.
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="gap-0 overflow-hidden rounded-lg p-0 sm:max-w-md">
        <div className="flex h-10 items-center border-b border-border bg-muted/40 px-4 text-xs text-muted-foreground">
          Project
        </div>
        <AlertDialogHeader className="px-6 py-6">
          <AlertDialogTitle
            title={`Delete “${project.name}”?`}
            className="text-2xl font-semibold tracking-[-0.03em] [overflow-wrap:anywhere]"
          >
            Delete <span className="text-destructive">“{project.name}”</span>?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-[15px]">
            Its files, chats, env vars and skills are deleted for good, and it is
            removed from the showcase. This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="items-center border-t border-border bg-muted/30 px-6 py-3.5 sm:justify-between">
          <span className="hidden text-xs text-muted-foreground sm:block">
            Esc cancel
          </span>
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
            <AlertDialogCancel className="rounded-md">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={cn(buttonVariants({ variant: "destructive" }), "rounded-md")}
              onClick={handleDelete}
            >
              Delete project
            </AlertDialogAction>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/**
 * Renames a project in a small window, like the import dialog: the name field
 * with a live count, its error inline, and Save. Mount it with a `key` per
 * opening so the field starts from the current name.
 */
export const RenameProjectDialog = ({
  project,
  open,
  onOpenChange,
}: {
  project: Doc<"projects">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const renameProject = useRenameProject();
  const [name, setName] = useState(project.name);
  const [touched, setTouched] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = name.trim();
  const error = validateProjectName(trimmed);
  const showError = touched && error !== null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (error) return;
    onOpenChange(false);
    if (trimmed === project.name) return;
    renameProject({ id: project._id, name: trimmed }).then(
      () => toast.success("Project renamed"),
      () => toast.error("Couldn't rename the project", { description: "The name is unchanged. Try again." }),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="gap-0 overflow-hidden rounded-lg p-0 sm:max-w-md"
        // Not `autoFocus`: the menu this opens from takes the focus back while it closes.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
          inputRef.current?.select();
        }}
      >
        <div className="flex h-10 items-center justify-between border-b border-border bg-muted/40 pl-4 pr-1 text-xs text-muted-foreground">
          <span>Project</span>
          <DialogClose className="grid size-8 place-items-center rounded-md transition-colors hover:bg-muted hover:text-foreground">
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </DialogClose>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="px-6 pt-6 pb-6">
            <DialogHeader className="mb-6">
              <DialogTitle className="text-2xl font-semibold tracking-[-0.03em]">
                Rename <span className="text-brand">project</span>
              </DialogTitle>
              <DialogDescription className="truncate text-[15px]">
                Currently “{project.name}”.
              </DialogDescription>
            </DialogHeader>
            <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
              <label htmlFor="rename-project">Project name</label>
              <span className={trimmed.length > PROJECT_NAME_MAX_LENGTH ? "text-destructive" : undefined}>
                {trimmed.length} / {PROJECT_NAME_MAX_LENGTH}
              </span>
            </div>
            <Input
              ref={inputRef}
              id="rename-project"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={showError}
              aria-describedby={showError ? "rename-project-error" : undefined}
              className="h-10 rounded-md text-[15px] focus-visible:border-brand/50 focus-visible:ring-4 focus-visible:ring-brand/10"
            />
            {showError && (
              <p id="rename-project-error" className="mt-2 text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="items-center border-t border-border bg-muted/30 px-6 py-3.5 sm:justify-between">
            <span className="hidden text-xs text-muted-foreground sm:block">
              ↵ Save · Esc cancel
            </span>
            <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
              <Button type="button" variant="outline" className="rounded-md" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={showError}
                className="rounded-md"
              >
                Save
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
