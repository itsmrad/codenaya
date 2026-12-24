import { useState } from "react";
import { useMutation } from "convex/react";
import { LockIcon, MoreHorizontalIcon } from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { convexErrorMessage } from "@/lib/convex-error";
import { isOptimisticFileId } from "@/features/projects/hooks/use-files";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuContent,
  ContextMenuTrigger,
  ContextMenuShortcut,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";

import { entryFocusKey, useExplorerFocusTarget } from "./focus";
import { useUploadTarget } from "./upload-context";
import { getItemPadding, ROW } from "./constants";
import { api } from "../../../../../convex/_generated/api";
import { Doc } from "../../../../../convex/_generated/dataModel";

const openMenuAt = (target: HTMLElement, x: number, y: number) => {
  target.dispatchEvent(new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    view: window,
  }));
};

export const TreeItemWrapper = ({
  item,
  lockedAbove,
  children,
  level,
  isActive,
  onClick,
  onDoubleClick,
  onRename,
  onDelete,
  onCreateFile,
  onCreateFolder,
}: {
  item: Doc<"files">;
  /** Locked through a folder above it, so it can't be unlocked on its own. */
  lockedAbove?: boolean;
  children?: React.ReactNode;
  level: number;
  isActive?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  onCreateFile?: () => void;
  onCreateFolder?: () => void;
}) => {
  const rowRef = useExplorerFocusTarget(item._id);
  const upload = useUploadTarget();
  const [dropTarget, setDropTarget] = useState(false);
  const setLocked = useMutation(api.files.setLocked);
  // #307: locks stop AI edits only; the user can still edit by hand.
  const toggleLock = () =>
    setLocked({ id: item._id, locked: !item.locked }).catch((error) =>
      toast.error(convexErrorMessage(error, "Couldn't change the lock")),
    );

  return (
    <ContextMenu>
      <div className="flex w-full items-center">
        <ContextMenuTrigger asChild>
          <button
            ref={rowRef}
            data-explorer-entry={isOptimisticFileId(item._id) ? undefined : entryFocusKey(item.parentId, item.name)}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onRename?.();
              }
            }}
            onDragOver={(e) => {
              if (item.type !== "folder" || ![...e.dataTransfer.types].includes("Files")) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "copy";
              setDropTarget(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(false);
            }}
            onDrop={(e) => {
              if (item.type !== "folder" || ![...e.dataTransfer.types].includes("Files")) return;
              e.preventDefault();
              e.stopPropagation();
              setDropTarget(false);
              upload?.dropFiles(e.dataTransfer, item._id);
            }}
            data-drop-target={dropTarget || undefined}
            className={cn(
              ROW,
              "group min-w-0 flex-1 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              item.type === "folder" && "text-foreground",
              isActive && "bg-accent font-semibold text-foreground hover:bg-accent",
              dropTarget && "bg-accent ring-2 ring-inset ring-ring",
            )}
            aria-current={isActive ? "true" : undefined}
            style={{ paddingLeft: getItemPadding(level, item.type === "file") }}
          >
            {children}
            {(item.locked || lockedAbove) && (
              <LockIcon
                aria-label={item.locked ? "Locked from AI edits" : "Locked from AI edits by a parent folder"}
                className={cn("ml-auto mr-2 size-3 shrink-0 text-muted-foreground", !item.locked && "opacity-50")}
              />
            )}
          </button>
        </ContextMenuTrigger>
        <button
          type="button"
          aria-label={`Actions for ${item.name}`}
          aria-haspopup="menu"
          className="mr-0.5 hidden size-11 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring pointer-coarse:grid"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const row = e.currentTarget.previousElementSibling;
            if (!(row instanceof HTMLElement)) return;
            const rect = e.currentTarget.getBoundingClientRect();
            openMenuAt(row, rect.left, rect.bottom);
          }}
        >
          <MoreHorizontalIcon className="size-4" />
        </button>
      </div>
      <ContextMenuContent
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-64"
      >
        {item.type === "folder" && (
          <>
            <ContextMenuItem
              onClick={onCreateFile}
              className="text-sm pointer-coarse:min-h-11"
            >
              New File...
            </ContextMenuItem>
            <ContextMenuItem
              onClick={onCreateFolder}
              className="text-sm pointer-coarse:min-h-11"
            >
              New Folder...
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => upload?.pickFiles(item._id)}
              className="text-sm pointer-coarse:min-h-11"
            >
              Upload files
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
         <ContextMenuItem
          onClick={onRename}
          className="text-sm pointer-coarse:min-h-11"
        >
          Rename...
          <ContextMenuShortcut>
            Enter
          </ContextMenuShortcut>
        </ContextMenuItem>
         <ContextMenuItem
          onClick={onDelete}
          className="text-sm pointer-coarse:min-h-11"
        >
          Delete...
        </ContextMenuItem>
        {!isOptimisticFileId(item._id) && (
          <>
            <ContextMenuSeparator />
            {lockedAbove && !item.locked ? (
              <ContextMenuItem disabled className="text-sm pointer-coarse:min-h-11">
                Locked by a parent folder
              </ContextMenuItem>
            ) : (
              <ContextMenuItem onClick={toggleLock} className="text-sm pointer-coarse:min-h-11">
                {item.locked ? "Unlock" : "Lock from AI"}
              </ContextMenuItem>
            )}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
};
